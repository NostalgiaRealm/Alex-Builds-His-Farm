"""Shared x87 register/environment lowering for original native code.

The logical ST registers are exported Wasm globals. Push/pop rotate the eight
physical-register values, including stale empty values, so branches and helper
calls require no guessed floating stack signature. Values use binary64, matching
the inherited numeric representation (native 64-bit precision is documented).
"""
from wasmgen import *
from recompile import G_ST,G_CW,G_FTOP,G_FSW,G_FTAG,G_FIP,G_FOP,G_FDP


def add_helpers(ctx, first_index, helpers):
    def add(name,params,results,locals_decl,c):
        ctx.rt[name]=first_index+len(helpers)
        helpers.append((name,ctx.mod.add_type(params,results),locals_decl,c))


    c=Code();c.get(0);c.call(ctx.rt['frndint']);c.set(0)
    c.get(0);c.f64(-32768.0);c.op(F64_GE);c.get(0);c.f64(32767.0);c.op(F64_LE,I32_AND)
    c.if_();c.get(0);c.op(I32_TRUNC_F64_S);c.op(RETURN);c.end();c.i32(0x8000)
    add('fist16',[F64],[I32],[],c)

    c=Code()
    c.gget(G_FSW); c.i32(~0x3800); c.op(I32_AND)
    c.gget(G_FTOP); c.i32(11); c.op(I32_SHL,I32_OR)
    add('fp_status',[],[I32],[],c)

    for increment in (True,False):
        c=Code()
        c.gget(G_ST[0 if increment else 7]); c.set(0)
        if increment:
            for k in range(7): c.gget(G_ST[k+1]);c.gset(G_ST[k])
        else:
            for k in range(7,0,-1): c.gget(G_ST[k-1]);c.gset(G_ST[k])
        c.get(0);c.gset(G_ST[7 if increment else 0])
        c.gget(G_FTOP);c.i32(1 if increment else -1);c.op(I32_ADD);c.i32(7);c.op(I32_AND);c.gset(G_FTOP)
        c.gget(G_FTAG);c.i32(2);c.op(I32_SHR_U if increment else I32_SHL)
        c.gget(G_FTAG);c.i32(14);c.op(I32_SHL if increment else I32_SHR_U)
        c.op(I32_OR);c.i32(0xffff);c.op(I32_AND);c.gset(G_FTAG)
        c.gget(G_FSW);c.i32(~0x200);c.op(I32_AND);c.gset(G_FSW)
        add('fp_inc' if increment else 'fp_dec',[],[],[(1,F64)],c)

    c=Code();c.call(ctx.rt['fp_dec']);c.get(0);c.gset(G_ST[0])
    c.gget(G_FTAG);c.i32(~3);c.op(I32_AND);c.gset(G_FTAG)
    add('fp_push',[F64],[],[],c)
    c=Code();c.gget(G_FTAG);c.i32(3);c.op(I32_OR);c.gset(G_FTAG);c.call(ctx.rt['fp_inc'])
    add('fp_pop',[],[],[],c)

    c=Code()
    for idx,val in [(G_CW,0x37f),(G_FTOP,0),(G_FSW,0),(G_FTAG,0xffff),(G_FIP,0),(G_FOP,0),(G_FDP,0)]:c.i32(val);c.gset(idx)
    add('fp_init',[],[],[],c)

    # Reconstruct classification tags at save time; empty tags are persistent.
    c=Code();c.i32(0);c.set(0)
    for k,g in enumerate(G_ST):
        c.gget(G_FTAG);c.i32(2*k);c.op(I32_SHR_U);c.i32(3);c.op(I32_AND);c.i32(3);c.op(I32_EQ)
        c.if_();c.i32(3);c.set(1)
        c.else_()
        c.gget(g);c.f64(0.0);c.op(F64_EQ)
        c.if_();c.i32(1);c.set(1)
        c.else_()
        c.gget(g);c.op(I64_REINTERPRET_F64);c.i64(52);c.op(I64_SHR_U,I32_WRAP_I64);c.i32(0x7ff);c.op(I32_AND);c.set(1)
        c.get(1);c.i32(0x7ff);c.op(I32_EQ);c.i32(1);c.op(I32_SHL);c.set(1)
        c.end();c.end()
        c.get(0);c.get(1);c.i32(2*k);c.op(I32_SHL,I32_OR);c.set(0)
    # Logical tag bits -> physical register order.
    c.get(0);c.gget(G_FTOP);c.i32(1);c.op(I32_SHL,I32_SHL)
    c.get(0);c.i32(16);c.gget(G_FTOP);c.i32(1);c.op(I32_SHL,I32_SUB,I32_SHR_U)
    c.op(I32_OR);c.i32(0xffff);c.op(I32_AND)
    add('fp_tags',[],[I32],[(2,I32)],c)

    c=Code();c.get(0);c.gget(G_CW);c.mem(I32_STORE)
    c.get(0);c.call(ctx.rt['fp_status']);c.mem(I32_STORE,4)
    c.get(0);c.call(ctx.rt['fp_tags']);c.mem(I32_STORE,8)
    c.get(0);c.gget(G_FIP);c.mem(I32_STORE,12)
    c.get(0);c.gget(G_FOP);c.i32(16);c.op(I32_SHL);c.mem(I32_STORE,16)
    c.get(0);c.gget(G_FDP);c.mem(I32_STORE,20)
    c.get(0);c.i32(0);c.mem(I32_STORE,24)
    c.gget(G_CW);c.i32(0x3f);c.op(I32_OR);c.gset(G_CW)
    add('fp_fnstenv',[I32],[],[],c)

    c=Code();c.get(0);c.mem(I32_LOAD16_U);c.gset(G_CW)
    c.get(0);c.mem(I32_LOAD16_U,4);c.set(1)
    c.get(1);c.i32(11);c.op(I32_SHR_U);c.i32(7);c.op(I32_AND);c.set(2)
    c.block();c.loop();c.gget(G_FTOP);c.get(2);c.op(I32_EQ);c.br_if(1);c.call(ctx.rt['fp_inc']);c.br(0);c.end();c.end()
    c.get(1);c.i32(~0x3800);c.op(I32_AND);c.gset(G_FSW)
    c.get(0);c.mem(I32_LOAD16_U,8);c.set(1)
    c.get(1);c.get(2);c.i32(1);c.op(I32_SHL,I32_SHR_U)
    c.get(1);c.i32(16);c.get(2);c.i32(1);c.op(I32_SHL,I32_SUB,I32_SHL)
    c.op(I32_OR);c.i32(0xffff);c.op(I32_AND);c.gset(G_FTAG)
    for idx,off in [(G_FIP,12),(G_FDP,20)]:c.get(0);c.mem(I32_LOAD,off);c.gset(idx)
    c.get(0);c.mem(I32_LOAD16_U,18);c.i32(0x7ff);c.op(I32_AND);c.gset(G_FOP)
    add('fp_fldenv',[I32],[],[(2,I32)],c)

    c=Code();c.get(0);c.call(ctx.rt['fp_fnstenv'])
    for k,g in enumerate(G_ST):c.get(0);c.i32(28+10*k);c.op(I32_ADD);c.gget(g);c.call(ctx.rt['fst80'])
    c.call(ctx.rt['fp_init']);add('fp_fnsave',[I32],[],[],c)
    c=Code();c.get(0);c.call(ctx.rt['fp_fldenv'])
    for k,g in enumerate(G_ST):c.get(0);c.i32(28+10*k);c.op(I32_ADD);c.call(ctx.rt['fld80']);c.gset(g)
    add('fp_frstor',[I32],[],[],c)

    # FXTRACT: exponent remains ST1, signed significand is pushed at ST0.
    c=Code();c.get(0);c.op(F64_ABS);c.call(ctx.rt['log2']);c.op(F64_FLOOR);c.set(1)
    c.get(1);c.gset(G_ST[0])
    c.get(0);c.f64(0);c.op(F64_EQ)
    c.get(0);c.op(F64_ABS);c.f64(float('inf'));c.op(F64_EQ,I32_OR)
    c.if_();c.get(0);c.call(ctx.rt['fp_push'])
    c.else_();c.get(0);c.get(1);c.call(ctx.rt['pow2']);c.op(F64_DIV);c.call(ctx.rt['fp_push']);c.end()
    add('fp_extract',[F64],[],[(1,F64)],c)
