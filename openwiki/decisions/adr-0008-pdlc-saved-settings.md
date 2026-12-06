---
type: Decision
title: ADR-0008 — the pdlc server keeps its settings across an upgrade
description: The maintainer's 2026-12-06 decision that the pdlc server keeps its four settings, token included, in one saved-settings file of its own outside the extension folder, with the token under Windows DPAPI for the current user, so a newer .mcpb installs with no retyping; the host's value always wins; the four manifest settings become optional; constitution 1.2.0 allows exactly this one file; and why a self-updating launcher, Credential Manager and a token-less copy were not taken.
tags: [decision, adr, pdlc, mcp, secrets, claude-desktop]
resource: docs/decisions/ADR-0008-pdlc-saved-settings.md
resource-sha256: 9aedf48bc453df87fef40d822fd03ce828c4dd21dc2771b74b8c2f75977eafd5
timestamp: 2026-12-06T22:03:13.060Z
---

# ADR-0008 — the pdlc server keeps its settings across an upgrade

Accepted on 2026-12-06. Every `pdlc` server change ships as a new `.mcpb`. Upgrading meant uninstalling,
reinstalling and typing all four settings again, the token included. Claude Desktop does not document whether it keeps
an extension's settings when a newer `.mcpb` is installed over the old one, and a public report says a reinstall
drops them.

The server now keeps its own copy of the four settings in **one** file:

- outside the extension's install folder;
- private to the Windows user;
- replaced whole on each save.

The token is encrypted there with Windows DPAPI (`CurrentUser`), through the built-in PowerShell the server already
uses. A value set in Claude Desktop always wins and replaces the saved one. An empty one falls back to the saved copy.

## Gotchas

- **It needed a constitution amendment** (MINOR, 1.1.0 → 1.2.0). The operator-tool credential rule said the
  credential never appears in a file the server writes. 1.2.0 allows exactly this one file, for this server class
  only ([the constitution](../process/constitution.md)).
- **The saved copy outlives an uninstall.** Removing it is a runbook step, and revoking the token on the forge is the
  real kill switch.
- **The exposure is the same as Claude Desktop's own store.** Both copies are protected by a key DPAPI holds for the
  user, and both decrypt for anything running as that user.
- **Not taken:** a self-updating launcher (it downloads and runs code), Credential Manager (same protection, more
  code), and saving only the three non-secret settings (the token is what needed saving).
- **The skill zip is still re-uploaded by hand** after an upgrade that changes it.
