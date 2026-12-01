---
description: Quiz while you wait. on | off | skip | status | open | topics
argument-hint: 'on | off | skip | status | open | topics'
allowed-tools: ['Bash(node:*)']
---

!`node "${CLAUDE_PLUGIN_ROOT}/dist/cli/whetstone.js" $ARGUMENTS`

The output above comes from the whetstone plugin's CLI. Relay it to the user in one or two short lines, exactly as reported. If it shows that `node` was not found, tell the user Whetstone needs Node 20 or newer on PATH and that its hooks do nothing until then. Do not run any other commands, do not start other work, and do not quiz the user yourself.
