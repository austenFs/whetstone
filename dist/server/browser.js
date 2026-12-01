// Open a URL in the default browser without a shell (the URL carries the token).
import { spawn } from 'node:child_process';
import { log } from '../shared/store.js';
export function openBrowser(url) {
    try {
        const [cmd, args] = process.platform === 'win32'
            ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
            : process.platform === 'darwin'
                ? ['open', [url]]
                : ['xdg-open', [url]];
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
        child.on('error', (e) => log('daemon', 'browser launch failed', e));
        child.unref();
    }
    catch (e) {
        log('daemon', 'browser launch failed', e);
    }
}
