---
"@reflag/cli": patch
---

`reflag mcp --editor claude` now writes a working Claude Desktop entry. Claude Desktop's config file only runs local stdio servers, so the CLI adds an `npx -y mcp-remote <url>` bridge instead of a `url` entry, recognizes an existing Reflag entry in either shape, and supports the Linux config path. After writing, it reminds you to restart Claude Desktop and mentions adding the URL as a custom connector instead.
