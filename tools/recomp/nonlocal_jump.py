"""Translate the MSVC nonlocal transfer between Alex's script parser frames."""
from capstone.x86 import X86_OP_IMM, X86_OP_MEM

from recompile import G_EBP, G_EBX, G_EDI, G_ESI, TIB_BASE, MAP_LO, CODE_MAP
from wasmgen import *


def find_sites(rec):
    """Match the actual setjmp import and its import veneer, then index return PCs."""
    slot = next(a for a,n in rec.img.iat.items() if n == 'MSVCRT.DLL!_setjmp3')
    veneers = set()
    for entry, f in rec.funcs.items():
        first = rec.decode(entry)
        if first.mn == 'jmp' and first.ops[0].type == X86_OP_MEM and first.ops[0].disp == slot:
            veneers.add(entry)
    owners = {}
    for entry, f in rec.funcs.items():
        pcs = set()
        for block in f.blocks.values():
            for insn in block.insns:
                if insn.mn != 'call':
                    continue
                op = insn.ops[0]
                if ((op.type == X86_OP_IMM and op.imm in veneers) or
                    (op.type == X86_OP_MEM and not op.base and not op.index and op.disp == slot)):
                    pcs.add(insn.next)
        if pcs:
            # The saved EBP then uniquely identifies this recursive invocation:
            # the frame pointer is one native stack word below the entry ESP.
            start = entry - rec.img.base
            if bytes(rec.img.mem[start:start+3]) != bytes.fromhex('558bec'):
                raise ValueError(f'Setjmp owner {entry:08x} needs a frame identification rule')
            owners[entry] = sorted(pcs)
    rec.ret_store_targets.update(veneers)
    return owners


def emit_throw(c):
    # A C longjmp with value zero resumes setjmp with value one.
    c.get(0)
    c.mem(I32_LOAD, 4)
    c.get(0)
    c.mem(I32_LOAD, 8)
    c.tee(1)
    c.i32(1)
    c.get(1)
    c.op(SELECT)
    c.op(0x08, 0)  # throw the module's private (buffer, result) tag


def emit_guard(ctx, body, continuations):
    c = Code()
    buf, value, pc = 4, 5, 6
    c.loop()
    c.op(0x06, VOID)  # try
    c.get(pc)
    c.op(I32_EQZ)
    c.if_()
    for arg in range(4):
        c.get(arg)
    c.call(body)
    c.op(RETURN)
    c.else_()
    for offset, reg in ((0,G_EBP), (4,G_EBX), (8,G_EDI), (12,G_ESI)):
        c.get(buf)
        c.mem(I32_LOAD, offset)
        c.gset(reg)
    c.i32(TIB_BASE)
    c.get(buf)
    c.mem(I32_LOAD, 24)
    c.mem(I32_STORE)
    c.get(buf)
    c.mem(I32_LOAD,16)
    c.get(value)
    c.get(2)
    c.get(3)
    c.get(pc)
    c.i32(MAP_LO)
    c.op(I32_SUB)
    c.i32(1)
    c.op(I32_SHL)
    c.i32(CODE_MAP)
    c.op(I32_ADD)
    c.mem(I32_LOAD16_U)
    c.call_indirect(ctx.type0)
    c.op(RETURN)
    c.end()
    c.op(0x07,0)  # catch only this module's private nonlocal-transfer tag
    c.set(value)
    c.set(buf)
    c.get(buf)
    c.mem(I32_LOAD,20)
    c.set(pc)
    c.get(buf)
    c.mem(I32_LOAD)
    c.get(0)
    c.i32(4)
    c.op(I32_SUB, I32_EQ)
    for k,target in enumerate(continuations):
        c.get(pc)
        c.i32(target)
        c.op(I32_EQ)
        if k:
            c.op(I32_OR)
    c.op(I32_AND)
    c.br_if(1)
    c.get(buf)
    c.get(value)
    c.op(0x08,0)
    c.end()
    c.end()
    c.op(UNREACHABLE)
    return c.b
