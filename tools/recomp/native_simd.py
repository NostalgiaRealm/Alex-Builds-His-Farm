"""Direct MMX bit-vector lowering for the original audio mixers and decoders."""
from capstone.x86 import *
from wasmgen import *
from recompile import G_MM,G_FTAG,G_FTOP,L_IA,L_IB,L_IC,L_T2,Unsupported
MM={r:k for k,r in enumerate((X86_REG_MM0,X86_REG_MM1,X86_REG_MM2,X86_REG_MM3,X86_REG_MM4,X86_REG_MM5,X86_REG_MM6,X86_REG_MM7))}


def is_mmx(i):
    return i.mn=='emms' or any(o.type==X86_OP_REG and o.reg in MM for o in i.ops)


def emit_mmx(f,i):
    c=f.c;mn=i.mn;ops=i.ops
    if mn=='emms':c.i32(0xffff);c.gset(G_FTAG);return
    c.i32(0);c.gset(G_FTAG);c.i32(0);c.gset(G_FTOP)
    def rd(o):
        if o.type==X86_OP_REG and o.reg in MM:c.gget(G_MM[MM[o.reg]])
        elif o.type==X86_OP_MEM:
            off=f.ea(o)
            if o.size==8:c.mem(I64_LOAD,off)
            else:c.mem(I32_LOAD,off);c.op(I64_EXTEND_I32_U)
        else:f.rd(o);c.op(I64_EXTEND_I32_U)
    def wr(o):
        if o.type==X86_OP_REG:
            if o.reg in MM:c.gset(G_MM[MM[o.reg]])
            else:c.op(I32_WRAP_I64);f.wr_reg(o.reg)
        else:
            c.set(L_IC);off=f.ea(o);c.get(L_IC)
            if o.size==4:c.op(I32_WRAP_I64);c.mem(I32_STORE,off)
            else:c.mem(I64_STORE,off)
    def lane(li,k,w,signed=False):
        c.get(li);c.i64(k*w);c.op(I64_SHR_U,I32_WRAP_I64)
        if signed and w<32:c.i32(32-w);c.op(I32_SHL);c.i32(32-w);c.op(I32_SHR_S)
        elif w<32:c.i32((1<<w)-1);c.op(I32_AND)
    def append(k,w):
        c.op(I64_EXTEND_I32_U);c.i64((1<<w)-1);c.op(I64_AND);c.i64(k*w);c.op(I64_SHL)
        c.get(L_IC);c.op(I64_OR);c.set(L_IC)
    if mn in ('movq','movd'):
        rd(ops[1])
        if mn=='movd':c.i64(0xffffffff);c.op(I64_AND)
        wr(ops[0]);return
    rd(ops[0]);c.set(L_IA);rd(ops[1]);c.set(L_IB)
    if mn in ('pand','por','pxor','pandn'):
        c.get(L_IA)
        if mn=='pandn':c.i64(-1);c.op(I64_XOR)
        c.get(L_IB);c.op({'pand':I64_AND,'pandn':I64_AND,'por':I64_OR,'pxor':I64_XOR}[mn]);wr(ops[0]);return
    c.i64(0);c.set(L_IC)
    if mn.startswith(('psll','psrl','psra')):
        w={'w':16,'d':32,'q':64}[mn[-1]];arithmetic=mn.startswith('psra');left=mn.startswith('psll')
        # The full unsigned 64-bit count is compared before Wasm's masked shift.
        c.get(L_IB);c.i64(w);c.op(I64_LT_U);c.if_()
        if w==64:
            c.get(L_IA);c.get(L_IB);c.op(I64_SHL if left else I64_SHR_U);c.set(L_IC)
        else:
            for k in range(64//w):
                lane(L_IA,k,w,arithmetic);c.get(L_IB);c.op(I32_WRAP_I64)
                c.op(I32_SHL if left else I32_SHR_S if arithmetic else I32_SHR_U);append(k,w)
        c.else_()
        if arithmetic:
            for k in range(64//w):lane(L_IA,k,w,True);c.i32(31);c.op(I32_SHR_S);append(k,w)
        c.end()
    elif mn in ('paddw', 'psubw', 'paddd', 'psubd', 'paddsw', 'psubsw', 'pmulhw', 'pmullw'):
        width = 32 if mn.endswith('d') else 16
        saturating = mn in ('paddsw', 'psubsw')
        signed = saturating or mn == 'pmulhw'
        for k in range(64 // width):
            lane(L_IA, k, width, signed)
            lane(L_IB, k, width, signed)
            if mn.startswith('pmul'):
                c.op(I32_MUL)
                if mn == 'pmulhw':
                    c.i32(16)
                    c.op(I32_SHR_S)
            else:
                c.op(I32_ADD if mn.startswith('padd') else I32_SUB)
            if saturating:
                c.set(L_T2)
                for bound, comparison in ((-32768, I32_LT_S), (32767, I32_GT_S)):
                    c.get(L_T2)
                    c.i32(bound)
                    c.op(comparison)
                    c.if_()
                    c.i32(bound)
                    c.set(L_T2)
                    c.end()
                c.get(L_T2)
            append(k, width)
    elif mn == 'pmaddwd':
        for k in range(2):
            for j in (2 * k, 2 * k + 1):
                lane(L_IA, j, 16, True)
                lane(L_IB, j, 16, True)
                c.op(I32_MUL)
            c.op(I32_ADD)
            append(k, 32)
    elif mn.startswith('punpck'):
        w={'bw':8,'wd':16,'dq':32}[mn[-2:]];high=mn[6]=='h';start=32//w if high else 0
        for k in range(32//w):
            lane(L_IA,start+k,w);append(2*k,w)
            lane(L_IB,start+k,w);append(2*k+1,w)
    elif mn in ('packssdw','packsswb','packuswb'):
        w=32 if mn.endswith('dw') else 16;out=w//2;lo=0 if mn=='packuswb' else -(1<<(out-1));hi=(1<<out)-1 if mn=='packuswb' else (1<<(out-1))-1
        for src,li in enumerate((L_IA,L_IB)):
            for k in range(64//w):
                lane(li,k,w,True);c.set(L_T2)
                c.get(L_T2);c.i32(lo);c.op(I32_LT_S);c.if_();c.i32(lo);c.set(L_T2);c.end()
                c.get(L_T2);c.i32(hi);c.op(I32_GT_S);c.if_();c.i32(hi);c.set(L_T2);c.end()
                c.get(L_T2);append(src*(64//w)+k,out)
    elif mn.startswith(('pcmpeq','pcmpgt')):
        w={'b':8,'w':16,'d':32}[mn[-1]]
        for k in range(64//w):
            lane(L_IA,k,w,mn.startswith('pcmpgt'));lane(L_IB,k,w,mn.startswith('pcmpgt'))
            c.op(I32_EQ if mn.startswith('pcmpeq') else I32_GT_S);c.i32(-1);c.op(I32_MUL);append(k,w)
    else:raise Unsupported('MMX '+i.text+' at %08x'%i.addr)
    c.get(L_IC);wr(ops[0])
