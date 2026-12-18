/**
 * 글/댓글 입력 보조 (PC 사용자용)
 *  - Ctrl+Enter / Cmd+Enter: textarea 가 속한 폼 제출
 *  - textarea[data-md-preview]: 작성/미리보기 탭 (서버의 /forum/preview 로 게시글과 같은 렌더러/새니타이저 사용)
 *  - button[data-insert-md]: 지정한 textarea 의 커서 위치에 마크다운 삽입
 */
(function () {
    'use strict';

    // ---- Ctrl+Enter 로 제출 ----
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
        var target = e.target;
        if (!target || target.tagName !== 'TEXTAREA' || !target.form || target.disabled) return;

        e.preventDefault();
        var form = target.form;
        // 연속 입력으로 같은 글/댓글이 두 번 등록되지 않도록 잠시 막는다
        if (form.dataset.shortcutSent === '1') return;
        form.dataset.shortcutSent = '1';
        setTimeout(function () { delete form.dataset.shortcutSent; }, 3000);

        if (typeof form.requestSubmit === 'function') {
            form.requestSubmit();
        } else {
            form.submit();
        }
    });

    // ---- 마크다운 삽입 ----
    document.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('button[data-insert-md]') : null;
        if (!btn) return;
        var ta = document.getElementById(btn.getAttribute('data-target'));
        if (!ta) return;
        var text = btn.getAttribute('data-insert-md');
        // 입력창에 한 번도 커서를 둔 적이 없으면(selectionStart 가 0 으로 남아 있음) 끝에 붙인다
        var focused = ta.dataset.mdFocused === '1';
        var start = focused ? ta.selectionStart : ta.value.length;
        var end = focused ? ta.selectionEnd : start;
        var before = ta.value.slice(0, start);
        var prefix = before && !/\n$/.test(before) ? '\n' : '';
        ta.value = before + prefix + text + '\n' + ta.value.slice(end);
        var pos = (before + prefix + text + '\n').length;
        ta.focus();
        ta.setSelectionRange(pos, pos);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // ---- 미리보기 ----
    function setupPreview(ta) {
        var bar = document.createElement('div');
        bar.className = 'md-toolbar';
        bar.innerHTML =
            '<button type="button" class="md-tab active" data-mode="write">작성</button>' +
            '<button type="button" class="md-tab" data-mode="preview">미리보기</button>' +
            '<span class="md-hint">Ctrl+Enter 로 등록</span>';

        var preview = document.createElement('div');
        preview.className = 'md-preview markdown-content';
        preview.hidden = true;
        preview.setAttribute('aria-live', 'polite');

        ta.parentNode.insertBefore(bar, ta);
        ta.parentNode.insertBefore(preview, ta.nextSibling);

        var tabs = bar.querySelectorAll('.md-tab');
        var token = 0;

        function setMode(mode) {
            tabs.forEach(function (t) {
                t.classList.toggle('active', t.getAttribute('data-mode') === mode);
            });
            if (mode === 'write') {
                preview.hidden = true;
                ta.hidden = false;
                ta.focus();
                return;
            }
            var current = ++token;
            ta.hidden = true;
            preview.hidden = false;
            preview.textContent = '불러오는 중...';
            fetch('/forum/preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ content: ta.value })
            }).then(function (res) {
                return res.json().then(function (data) { return { ok: res.ok, data: data }; });
            }).then(function (r) {
                if (current !== token) return;
                if (!r.ok) {
                    preview.textContent = (r.data && r.data.error) || '미리보기를 불러오지 못했습니다.';
                    return;
                }
                // 서버(DOMPurify)에서 게시글 본문과 같은 규칙으로 정제한 HTML 이다
                preview.innerHTML = r.data.html || '<p class="md-empty">내용이 없습니다.</p>';
            }).catch(function () {
                if (current !== token) return;
                preview.textContent = '미리보기를 불러오지 못했습니다.';
            });
        }

        bar.addEventListener('click', function (e) {
            var tab = e.target.closest ? e.target.closest('.md-tab') : null;
            if (tab) setMode(tab.getAttribute('data-mode'));
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        document.querySelectorAll('textarea[data-md-preview]').forEach(function (ta) {
            ta.addEventListener('focus', function () { ta.dataset.mdFocused = '1'; });
            setupPreview(ta);
        });
    });
})();
