# lekalo-python-fastmcp

Декларативный data-only пакет FastMCP для [Lekalo](https://github.com/ichinya/lekalo). Для `runtime check` он поставляет правила `mcp.tools/v1`, а для `scan` — схему наблюдаемых регистраций `fastmcp-tools`. Статический анализ Python-кода и извлечение регистраций FastMCP реализованы в [lekalo-python](https://github.com/ichinya/lekalo-python). Потребитель переносимых правил может использовать любой runtime с поддержкой `mcp.tools/v1`.

## Portable rules

Select `gh/ichinya/lekalo-python-fastmcp` in the component rules. The package supplies `contracts/tools.json` for `mcp.tools/v1`. This opt-in check requires at least one uniquely named tool registered by a direct `@server.tool()` decorator in `main.py` or `server.py`.

## Observed tool registrations

`evidence/` is the data-only package for the `fastmcp-tools` observed family in Target Protocol 1.4.0. Pin it in the project's `lekalo.evidence.json`. The static Python scanner (`lekalo-python`) extracts verified `mcp.server.fastmcp.FastMCP` (and `fastmcp.FastMCP`) server/tool registrations across import aliases, provable subclasses, literal `@server.tool()` / explicit name / description declarations, provable parameter and return annotations, and unconditionally called nested registration functions. Lookalikes, local shadows, rebinding, wrappers, dynamic names, mutable registries, conditional registrations, and uncalled registrars record explicit uncertainty and `coverage: "partial"`.

Every emitted payload preserves the `runtime-catalog-unobserved` and `static-analysis-only` limitations so reports never present static evidence as an observed live `tools/list` runtime catalog. When `fastmcp-tools` is not enabled in `lekalo.evidence.json`, the generic Python scan runs unchanged.
