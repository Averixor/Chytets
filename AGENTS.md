# Chytets development guidance

- This is a Chrome Manifest V3 extension. Preserve the minimum Chrome version declared in src/manifest.json (currently 120); confirm API availability and provide tested fallbacks where needed.
- Use Modern Web Guidance and the Google Developer Knowledge MCP for current Chrome and web platform documentation.
- Experimental Origin Trial and volatile-feature guides are available for evaluation only. Do not require experimental APIs or change the manifest compatibility floor without an explicit project decision.
- Preserve offline, user-initiated speech and existing privacy constraints.
