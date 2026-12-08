export const REFRESH_COOKIE = 'shiphub_refresh';

export function setRefreshCookie(res, token, maxAgeSeconds, { secure = false } = {}) {
    const attributes = [
        `${REFRESH_COOKIE}=${encodeURIComponent(token)}`,
        'HttpOnly', 'SameSite=Strict', 'Path=/api/auth', `Max-Age=${maxAgeSeconds}`,
    ];
    if (secure) attributes.push('Secure');
    res.append('Set-Cookie', attributes.join('; '));
}

export function clearRefreshCookie(res, { secure = false } = {}) {
    const attributes = [`${REFRESH_COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/auth', 'Max-Age=0'];
    if (secure) attributes.push('Secure');
    res.append('Set-Cookie', attributes.join('; '));
}

export function readCookie(req, name) {
    const cookieHeader = req.headers.cookie ?? '';
    for (const part of cookieHeader.split(';')) {
        const [key, ...value] = part.trim().split('=');
        if (key === name) {
        try { return decodeURIComponent(value.join('=')); } catch { return null; }
        }
    }
    return null;
}