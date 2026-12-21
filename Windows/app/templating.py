"""Jinja based template rendering with a sandbox, typed evaluation and redaction."""
from __future__ import annotations

from collections.abc import Mapping
import json
import operator
import re
from typing import Any

from jinja2 import ChainableUndefined, TemplateError as JinjaTemplateError
from jinja2.sandbox import SandboxedEnvironment


class TemplateError(ValueError):
    pass


class KeyFirstEnvironment(SandboxedEnvironment):
    """Allow {{ body.items }} to read JSON key "items" instead of dict.items method."""

    def getattr(self, obj: Any, attribute: str) -> Any:
        if isinstance(obj, Mapping) and attribute in obj:
            return obj[attribute]
        return super().getattr(obj, attribute)


env = KeyFirstEnvironment(
    undefined=ChainableUndefined,
    autoescape=False,
    keep_trailing_newline=True,
)

_EXACT_RE = re.compile(r"^\s*\{\{(?P<expr>(?:(?!\}\}).)*)\}\}\s*$", re.S)
_NUM_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$")
_INT_RE = re.compile(r"^[+-]?\d+$")


def is_exact_expr(value: Any) -> bool:
    return isinstance(value, str) and bool(_EXACT_RE.match(value))


def _parse_number(value: Any) -> Any:
    """Return int/float when value looks like a plain number, else None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > 40 or not _NUM_RE.match(text):
        return None
    if _INT_RE.match(text):
        try:
            return int(text)
        except ValueError:
            return None
    try:
        return float(text)
    except ValueError:
        return None


def _tidy_number(value: Any) -> Any:
    if isinstance(value, float) and value == value and value not in (float("inf"), float("-inf")) and value.is_integer():
        return int(value)
    return value


class AutoNumStr(str):
    """A numeric-looking string that auto-converts to a number in arithmetic / ordering.

    Text behaviour (display, length, concatenation with non-numeric strings) stays that of str.
    """

    def _arith(self, other: Any, op, reverse: bool = False):
        a = _parse_number(self)
        b = _parse_number(other)
        if a is None or b is None:
            return NotImplemented
        if reverse:
            a, b = b, a
        return _tidy_number(op(a, b))

    def __add__(self, other):
        res = self._arith(other, operator.add)
        if res is not NotImplemented:
            return res
        if isinstance(other, str):
            return str.__add__(self, other)
        return NotImplemented

    def __radd__(self, other):
        res = self._arith(other, operator.add, reverse=True)
        if res is not NotImplemented:
            return res
        if isinstance(other, str):
            return str.__add__(other, self)
        return NotImplemented

    def __sub__(self, other):
        return self._arith(other, operator.sub)

    def __rsub__(self, other):
        return self._arith(other, operator.sub, reverse=True)

    def __mul__(self, other):
        return self._arith(other, operator.mul)

    def __rmul__(self, other):
        return self._arith(other, operator.mul, reverse=True)

    def __truediv__(self, other):
        return self._arith(other, operator.truediv)

    def __rtruediv__(self, other):
        return self._arith(other, operator.truediv, reverse=True)

    def __floordiv__(self, other):
        return self._arith(other, operator.floordiv)

    def __rfloordiv__(self, other):
        return self._arith(other, operator.floordiv, reverse=True)

    def __mod__(self, other):
        return self._arith(other, operator.mod)

    def __rmod__(self, other):
        return self._arith(other, operator.mod, reverse=True)

    def __neg__(self):
        num = _parse_number(self)
        return -num if num is not None else NotImplemented

    def __pos__(self):
        num = _parse_number(self)
        return num if num is not None else NotImplemented

    def __abs__(self):
        num = _parse_number(self)
        return abs(num) if num is not None else NotImplemented

    def _compare(self, other: Any, op):
        a = _parse_number(self)
        b = _parse_number(other)
        if a is not None and b is not None:
            return op(a, b)
        if isinstance(other, str):
            return op(str(self), str(other))
        return NotImplemented

    def __lt__(self, other):
        return self._compare(other, operator.lt)

    def __le__(self, other):
        return self._compare(other, operator.le)

    def __gt__(self, other):
        return self._compare(other, operator.gt)

    def __ge__(self, other):
        return self._compare(other, operator.ge)


def _wrap_for_template(value: Any, depth: int = 0) -> Any:
    """Wrap numeric-looking strings (recursively) so templates can do math on them.

    Containers are only copied when something inside actually changed.
    """
    if isinstance(value, AutoNumStr):
        return value
    if isinstance(value, str):
        if 0 < len(value) <= 40 and _NUM_RE.match(value.strip()):
            return AutoNumStr(value)
        return value
    if depth >= 20:
        return value
    if isinstance(value, dict):
        changed = False
        out = {}
        for k, v in value.items():
            nv = _wrap_for_template(v, depth + 1)
            out[k] = nv
            if nv is not v:
                changed = True
        return out if changed else value
    if isinstance(value, list):
        changed = False
        out_list = []
        for v in value:
            nv = _wrap_for_template(v, depth + 1)
            out_list.append(nv)
            if nv is not v:
                changed = True
        return out_list if changed else value
    if isinstance(value, tuple):
        changed = False
        out_tuple = []
        for v in value:
            nv = _wrap_for_template(v, depth + 1)
            out_tuple.append(nv)
            if nv is not v:
                changed = True
        return tuple(out_tuple) if changed else value
    return value


def _unwrap_auto(value: Any) -> Any:
    """Convert AutoNumStr back to plain str in evaluated results (keeps stored values clean)."""
    if isinstance(value, AutoNumStr):
        return str(value)
    if isinstance(value, str) or value is None or isinstance(value, (int, float, bool)):
        return value
    if isinstance(value, dict):
        changed = False
        out = {}
        for k, v in value.items():
            nv = _unwrap_auto(v)
            out[k] = nv
            if nv is not v:
                changed = True
        return out if changed else value
    if isinstance(value, (list, tuple)):
        changed = False
        out_list = []
        for v in value:
            nv = _unwrap_auto(v)
            out_list.append(nv)
            if nv is not v:
                changed = True
        if not changed:
            return value
        return out_list if isinstance(value, list) else tuple(out_list)
    return value


def _clean(value: Any) -> Any:
    if isinstance(value, ChainableUndefined):
        return None
    # jinja2.runtime.Undefined subclasses; avoid importing internals
    if type(value).__name__ in ("Undefined", "ChainableUndefined", "StrictUndefined"):
        return None
    return _unwrap_auto(value)


def eval_expr(expr: str, ctx: dict) -> Any:
    try:
        compiled = env.compile_expression(expr, undefined_to_none=False)
        return _clean(compiled(**_wrap_for_template(ctx)))
    except JinjaTemplateError as exc:
        raise TemplateError(f"表达式错误：{exc}") from exc
    except Exception as exc:  # arithmetic errors, bad filters, sandbox violations
        raise TemplateError(f"表达式执行失败：{exc}") from exc


def to_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, ensure_ascii=False, default=str)
    return str(value)


def render_text(template: Any, ctx: dict) -> str:
    if template is None:
        return ""
    if not isinstance(template, str):
        return to_text(template)
    match = _EXACT_RE.match(template)
    if match:
        return to_text(eval_expr(match.group("expr"), ctx))
    try:
        return env.from_string(template).render(**_wrap_for_template(ctx))
    except JinjaTemplateError as exc:
        raise TemplateError(f"模板渲染失败：{exc}") from exc
    except Exception as exc:
        raise TemplateError(f"模板渲染失败：{exc}") from exc


def render_value(template: Any, ctx: dict, value_type: str = "auto") -> Any:
    """Render a value according to a declared type."""
    if value_type == "auto":
        if is_exact_expr(template):
            return eval_expr(_EXACT_RE.match(template).group("expr"), ctx)
        if not isinstance(template, str):
            return template
        return render_text(template, ctx)
    if value_type == "string":
        return render_text(template, ctx)
    text = render_text(template, ctx) if isinstance(template, str) else to_text(template)
    if value_type == "number":
        stripped = text.strip()
        if stripped == "":
            raise TemplateError("数字值为空")
        try:
            num = float(stripped)
        except ValueError as exc:
            raise TemplateError(f"无法转换为数字：{text!r}") from exc
        return int(num) if num.is_integer() and not any(ch in stripped for ch in ".eE") else num
    if value_type == "boolean":
        low = text.strip().lower()
        if low in ("true", "1", "yes", "y", "on", "是"):
            return True
        if low in ("false", "0", "no", "n", "off", "否", ""):
            return False
        return bool(low)
    if value_type == "json":
        if is_exact_expr(template):
            raw = eval_expr(_EXACT_RE.match(template).group("expr"), ctx)
            if not isinstance(raw, str):
                return raw
            text = raw
        try:
            return json.loads(text)
        except Exception as exc:
            raise TemplateError(f"JSON 解析失败：{exc}") from exc
    raise TemplateError(f"不支持的变量类型：{value_type}")


def parse_operand(template: Any, ctx: dict) -> Any:
    """Evaluate a condition operand: exact expression -> typed, otherwise literal/rendered with scalar parsing."""
    if is_exact_expr(template):
        return eval_expr(_EXACT_RE.match(template).group("expr"), ctx)
    if isinstance(template, str) and "{{" in template:
        text = render_text(template, ctx)
    elif template is None:
        return ""
    else:
        text = template if isinstance(template, str) else to_text(template)
    stripped = text.strip()
    if stripped == "":
        return ""
    try:
        return json.loads(stripped)
    except Exception:
        return text


def render_deep(obj: Any, ctx: dict) -> Any:
    if isinstance(obj, dict):
        return {k: render_deep(v, ctx) for k, v in obj.items()}
    if isinstance(obj, list):
        return [render_deep(v, ctx) for v in obj]
    if isinstance(obj, str):
        if is_exact_expr(obj):
            return eval_expr(_EXACT_RE.match(obj).group("expr"), ctx)
        return render_text(obj, ctx)
    return obj


def redact(obj: Any, secret_values: list[str]) -> Any:
    """Recursively replace secret values inside strings."""
    secrets_to_hide = sorted({s for s in secret_values if isinstance(s, str) and len(s) >= 3}, key=len, reverse=True)
    if not secrets_to_hide:
        return obj
    if isinstance(obj, dict):
        return {k: redact(v, secrets_to_hide) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [redact(v, secrets_to_hide) for v in obj]
    if isinstance(obj, str):
        out = obj
        for secret in secrets_to_hide:
            if secret in out:
                out = out.replace(secret, "••••••")
        return out
    return obj


def truncate_for_log(value: Any, max_chars: int = 24000) -> Any:
    """Keep logs readable and bounded; returns JSON-serialisable data."""
    try:
        text = json.dumps(value, ensure_ascii=False, default=str)
    except Exception:
        text = str(value)
    if len(text) <= max_chars:
        try:
            return json.loads(text)
        except Exception:
            return text
    return {"_truncated": True, "preview": text[:max_chars] + "…", "original_chars": len(text)}
