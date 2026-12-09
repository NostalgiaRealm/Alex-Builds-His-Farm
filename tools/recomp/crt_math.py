"""Preserve the MSVCRT floating ABI for hot renderer calls inside WebAssembly."""
from recompile import G_ST0, G_ST1, G_EDX
from wasmgen import *

UNARY = {'sqrt': F64_SQRT, 'floor': F64_FLOOR, 'ceil': F64_CEIL, 'fabs': F64_ABS,
         'acos': None, 'asin': None, 'sin': None, 'cos': None, 'tan': None, 'exp': None}
BINARY = {'pow', 'atan2'}
SYMBOLS = set(UNARY) | BINARY | {'_ftol', '_CIacos', '_CIpow'}


def emit(ctx, symbol):
    c = Code()
    if symbol == '_ftol':
        c.gget(G_ST0)
        c.call(ctx.rt['ftol'])
        c.tee(4)
        c.i64(32)
        c.op(I64_SHR_U, I32_WRAP_I64)
        c.gset(G_EDX)
        c.call(ctx.rt['fp_pop'])
    elif symbol == '_CIacos':
        c.gget(G_ST0)
        c.call(ctx.rt['acos'])
        c.gset(G_ST0)
    elif symbol == '_CIpow':
        c.gget(G_ST1)
        c.gget(G_ST0)
        c.call(ctx.rt['pow'])
        c.call(ctx.rt['fp_pop'])
        c.gset(G_ST0)
    else:
        c.get(0)
        c.mem(F64_LOAD, 4)
        if symbol in BINARY:
            c.get(0)
            c.mem(F64_LOAD, 12)
        op = UNARY.get(symbol)
        if op is None:
            c.call(ctx.rt[symbol])
        else:
            c.op(op)
        c.call(ctx.rt['fp_push'])
    c.get(0)
    c.i32(4)
    c.op(I32_ADD)
    if symbol == '_ftol':
        c.get(4)
        c.op(I32_WRAP_I64)
        return [(1,I64)], c.b
    c.i32(0)
    return [], c.b
