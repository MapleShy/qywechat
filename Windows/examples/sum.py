#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""求和脚本（Python）：stdin 读 {"a": 数字, "b": 数字}，stdout 输出 {"sum": 和}。"""
import json
import sys
from decimal import Decimal, InvalidOperation


def to_decimal(value, name):
    if isinstance(value, bool) or value is None or str(value).strip() == "":
        raise ValueError(f"参数 {name} 必须是数字")
    try:
        num = Decimal(str(value).strip())
    except InvalidOperation:
        raise ValueError(f"参数 {name} 必须是数字，收到：{value!r}")
    if not num.is_finite():
        raise ValueError(f"参数 {name} 必须是有限数字")
    return num


def main():
    data = json.loads(sys.stdin.read() or "{}")
    if not isinstance(data, dict):
        print('stdin 必须是 JSON 对象，如 {"a": 5, "b": 3}', file=sys.stderr)
        return 1
    try:
        total = to_decimal(data.get("a"), "a") + to_decimal(data.get("b"), "b")
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    # 整数输出 8，小数输出 3.5
    result = int(total) if total == total.to_integral_value() else float(total)
    print(json.dumps({"sum": result}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
