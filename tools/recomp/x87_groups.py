"""Find balanced straight-line x87 runs with no observable intermediate stack."""
from capstone.x86 import X86_OP_MEM
from recompile import x87_stack_effect

ARITHMETIC = frozenset('fld fld1 fldz fldpi fldln2 fldlg2 fldl2e fldl2t fild fst fstp fist fistp fadd faddp fiadd fsub fsubr fsubp fsubrp fisub fisubr fmul fmulp fimul fdiv fdivr fdivp fdivrp fidiv fidivr fxch fchs fabs fsqrt'.split())
INTEGER = frozenset('mov movsx movzx lea push pop add sub inc dec or xor and shl shr sar imul neg not cmp test nop'.split())


def groups(instructions, barriers):
    spans = {}
    start = 0
    while start < len(instructions):
        if instructions[start].addr in barriers or instructions[start].mn not in ARITHMETIC:
            start += 1
            continue
        level = 0
        count = 0
        last = None
        last_memory = None
        for index in range(start,len(instructions)):
            insn = instructions[index]
            if insn.addr in barriers or (insn.mn not in INTEGER and insn.mn not in ARITHMETIC):
                break
            if insn.mn in INTEGER:
                continue
            count += 1
            level += x87_stack_effect(insn)[1]
            if insn.ops and insn.ops[0].type == X86_OP_MEM:
                last_memory = insn.addr
            if not level and count > 1:
                last = (index, last_memory)
        if last is None:
            start += 1
        else:
            spans[start] = last
            start = last[0] + 1
    return spans
