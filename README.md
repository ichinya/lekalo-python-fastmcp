# lekalo-python-fastmcp

Декларативный data-only пакет FastMCP для [Lekalo](https://github.com/ichinya/lekalo). Для `runtime check` он поставляет правила `mcp.tools/v1`, а для `scan` — схему наблюдаемых регистраций `fastmcp-tools`. Статический анализ Python-кода и извлечение регистраций FastMCP реализованы в [lekalo-python](https://github.com/ichinya/lekalo-python). Потребитель переносимых правил может использовать любой runtime с поддержкой `mcp.tools/v1`.

## Portable rules

Select `gh/ichinya/lekalo-python-fastmcp` in the component rules. The package supplies `contracts/tools.json` for `mcp.tools/v1`. This opt-in check requires at least one uniquely named tool registered by a direct `@server.tool()` decorator in `main.py` or `server.py`.

## Observed tool registrations

`evidence/` is the data-only package for the `fastmcp-tools` observed family in Target Protocol 1.4.0. Pin it in the project's `lekalo.evidence.json`. The payload keeps the tool name, registration path, and registration line verified by the public Python scanner (`lekalo-python`). Unsupported registration paths make coverage partial.
