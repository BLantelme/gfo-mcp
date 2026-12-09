# Security policy

GFO's purpose is to limit what an AI assistant can do with your files. A flaw in those limits is a security issue.

## In scope

- Any way to delete, overwrite or modify file contents through GFO.
- Any way to reach a path outside the configured root (traversal, links, junctions, Unicode or case tricks).
- Any way to execute a batch without approval on the approval page, or to approve from another website or process without the token.
- Any way to read or alter the audit log through the MCP tools.
- Exposure of protected names through the tools.

## Out of scope

- Attacks that require malware or another person already running code under your user account. GFO is not an operating-system sandbox.
- Vulnerabilities in Claude Desktop, Node.js or sync clients themselves (please report them to their vendors).

## Reporting

Please **do not open a public issue**. Use GitHub's private vulnerability reporting instead:
[Report a vulnerability](https://github.com/BLantelme/gfo-mcp/security/advisories/new).

Include the GFO version, your operating system, and steps to reproduce. You will receive an answer within 7 days. Fixes are released as soon as possible and credited in the changelog unless you prefer otherwise.

## Supported versions

Only the latest release receives security fixes.
