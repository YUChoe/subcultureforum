const { escapeHtml: escapeText } = require('./markdown');

/**
 * EJS 템플릿 문자열 안에서 사용자 입력을 안전하게 출력하기 위한 헬퍼
 * (app.locals 로 등록되어 모든 뷰에서 사용 가능)
 */

// HTML 텍스트/속성값용 이스케이프. null/undefined/숫자도 문자열로 변환해 처리한다.
function escapeHtml(value) {
    if (value === null || value === undefined) {
        return '';
    }
    return escapeText(String(value));
}

// onclick="fn(${jsAttr(value)})" 처럼 HTML 속성 안의 JS 인자로 쓸 값
// JSON 문자열로 만든 뒤 HTML 이스케이프한다 (따옴표가 &quot; 가 되어 속성을 벗어날 수 없음)
function jsAttr(value) {
    return escapeHtml(JSON.stringify(value === undefined ? null : value));
}

// <script> 블록 안의 JS 리터럴로 쓸 값. </script>, <!-- 등으로 블록을 닫지 못하도록 이스케이프한다.
function jsString(value) {
    return JSON.stringify(value === undefined ? null : value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

// SQLite CURRENT_TIMESTAMP ? 'YYYY-MM-DD HH:MM:SS' (UTC, ??? ?? ??) ????.
// new Date(???) ? ?? ?? ?? ???? ????? UTC ? ???? ????.
const LIST_TIME_ZONE = process.env.TIMEZONE || 'Asia/Seoul';

function parseDbDate(value) {
    if (!value) return null;
    const s = String(value);
    const d = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? null : d;
}

function kstParts(date) {
    const parts = {};
    for (const p of new Intl.DateTimeFormat('en-GB', {
        timeZone: LIST_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date)) {
        parts[p.type] = p.value;
    }
    return parts;
}

// ??? ??: ???? HH:mm, ? ??? YY.MM.DD
function formatListDate(value, now = new Date()) {
    const d = parseDbDate(value);
    if (!d) return '';
    const a = kstParts(d);
    const b = kstParts(now);
    if (a.year === b.year && a.month === b.month && a.day === b.day) {
        return a.hour + ':' + a.minute;
    }
    return a.year.slice(2) + '.' + a.month + '.' + a.day;
}

// title ??? ?? ??: YYYY-MM-DD HH:mm
function formatFullDate(value) {
    const d = parseDbDate(value);
    if (!d) return '';
    const a = kstParts(d);
    return a.year + '-' + a.month + '-' + a.day + ' ' + a.hour + ':' + a.minute;
}

// 파일 크기 표시: 1KB 미만은 바이트, 이상은 KB/MB (Math.round(bytes / 1024) 로 하면 작은 파일이 0KB 로 보였다)
function formatFileSize(bytes) {
    const n = Number(bytes);
    if (!isFinite(n) || n < 0) return '';
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + 'KB';
    return (n / (1024 * 1024)).toFixed(1) + 'MB';
}

module.exports = { escapeHtml, jsAttr, jsString, formatListDate, formatFullDate, formatFileSize };