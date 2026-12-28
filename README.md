# lekalo-python-fastmcp

The root rules require `lekalo-python` >=0.3.3 and <1.0.0. Conditional tool registrations count as dynamic sites with control-flow uncertainty.

Декларативный data-only пакет FastMCP для [Lekalo](https://github.com/ichinya/lekalo). Для `runtime check` он поставляет правила `mcp.tool-registrations/v1`, а для `scan` — схему наблюдаемых регистраций `fastmcp-tools`. Статический анализ Python-кода и извлечение регистраций FastMCP реализованы в [lekalo-python](https://github.com/ichinya/lekalo-python). Потребитель переносимых правил может использовать любой runtime с поддержкой `mcp.tool-registrations/v1`.

## Portable rules

Select `gh/ichinya/lekalo-python-fastmcp` in the component rules. The package supplies `contracts/tools.json` for `mcp.tool-registrations/v1` via `python.tool-registration/v1`. This opt-in check requires at least one tool registration site (`total_sites >= 1`) with no duplicate static tool names in `main.py` or `server.py`. It recognizes:

- direct `@server.tool()` / `@server.tool(name="...")` decorators;
- programmatic `server.add_tool(...)` calls with provable literal names (`server.add_tool(fn, name="...")`, `server.add_tool(fn)`, `server.add_tool(Tool(name="..."))`, `server.add_tool(Tool.from_function(...))`);
- dynamic/loop/conditional registrations (for example `for descriptor in build_tool_descriptors(spec): server.add_tool(SpecTool(...))`), recording exact file/line sites with explicit uncertainty (`names_statically_known: false`, `uncertainty: "dynamic-tool-names"` or `"control-flow-dependent"`) without pretending static name completeness.

Strict consumers that require statically known tool names only can either assert `names_statically_known: true` on `mcp.tool-registrations/v1` or bind `mcp.tools/v1` directly.

## Observed tool registrations

`evidence/` is the data-only package for the `fastmcp-tools` observed family in Target Protocol 1.4.0. Pin it in the project's `lekalo.evidence.json`. The static Python scanner (`lekalo-python`) extracts verified `mcp.server.fastmcp.FastMCP` (and `fastmcp.FastMCP`) server/tool registrations across import aliases, provable subclasses, literal `@server.tool()` / explicit name / description declarations, provable parameter and return annotations, and unconditionally called nested registration functions. Lookalikes, local shadows, rebinding, wrappers, dynamic names, mutable registries, conditional registrations, and uncalled registrars record explicit uncertainty and `coverage: "partial"`.

Every emitted payload preserves the `runtime-catalog-unobserved` and `static-analysis-only` limitations so reports never present static evidence as an observed live `tools/list` runtime catalog. When `fastmcp-tools` is not enabled in `lekalo.evidence.json`, the generic Python scan runs unchanged.
