// Pure mapping from a Claude Code hook event to a daemon request.
// Kept free of I/O so it is unit-testable.
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CMD_RE = /^\s*\/(?:whetstone:)?whetstone\b[ \t]*([a-z]*)/i;
export function parseWhetstoneCommand(prompt) {
    const m = CMD_RE.exec(prompt);
    if (!m)
        return null;
    return (m[1] || 'status').toLowerCase();
}
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
export function routeHookEvent(event, input, parseCmd = parseWhetstoneCommand) {
    const session = str(input.session_id, 200) || 'default';
    const cwd = str(input.cwd, 1000) || process.cwd();
    switch (event) {
        case 'SessionStart':
            // A fresh session is off until /whetstone on, so never spawn for it.
            return {
                path: '/session/start',
                body: { session, cwd, source: str(input.source, 50) },
                session,
                requireOn: false,
            };
        case 'UserPromptSubmit': {
            const sub = parseCmd(str(input.prompt));
            if (sub !== null) {
                // A /whetstone prompt applies the mode change for this exact session id
                // and never starts a turn.
                if (sub === 'on')
                    return { path: '/on', body: { session, cwd }, session, requireOn: false, spawnIfDown: true };
                if (sub === 'off' || sub === 'skip')
                    return { path: `/${sub}`, body: { session }, session, requireOn: false, spawnIfDown: false };
                if (sub === 'open')
                    return { path: '/open', body: { session, cwd }, session, requireOn: false };
                return null;
            }
            return { path: '/turn/start', body: { session, cwd, prompt: str(input.prompt) }, session, requireOn: true };
        }
        case 'PreToolUse':
            return {
                path: '/turn/asking',
                body: { session, reason: str(input.tool_name, 100) || 'question' },
                session,
                requireOn: true,
            };
        case 'Notification':
            return {
                path: '/turn/asking',
                body: {
                    session,
                    reason: str(input.notification_type, 100) || 'notification',
                    message: str(input.message, 200),
                },
                session,
                requireOn: true,
            };
        case 'PostToolUse': {
            const tool = str(input.tool_name, 100);
            const ti = (input.tool_input ?? {});
            const file = EDIT_TOOLS.has(tool) ? str(ti.file_path, 1000) || str(ti.notebook_path, 1000) || null : null;
            return { path: '/turn/event', body: { session, tool, file }, session, requireOn: true };
        }
        case 'Stop':
            return { path: '/turn/end', body: { session, cwd }, session, requireOn: true };
        case 'SessionEnd':
            return {
                path: '/session/end',
                body: { session, reason: str(input.reason, 100) },
                session,
                requireOn: false,
                spawnIfDown: false,
            };
        default:
            return null;
    }
}
