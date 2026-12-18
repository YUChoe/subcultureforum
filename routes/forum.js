const express = require('express');
const { body, validationResult } = require('express-validator');
const ForumService = require('../services/ForumService');
const { uploadFormFiles, handleUploadError } = require('../middleware/upload');
const { createLimiter } = require('../middleware/rateLimit');
const SEOService = require('../services/SEOService');
const { renderMarkdown } = require('../utils/markdown');
const router = express.Router();

// 게시글 작성: 사용자 당 10분에 10개. 제한에 걸려도 입력한 내용이 사라지지 않도록 작성 폼을 다시 보여준다.
const postCreateLimiter = createLimiter({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    message: '게시글을 너무 자주 작성하고 있습니다.',
    onLimit: async (req, res, message) => {
        try {
            const subforum = await forumService.getSubforumById(parseInt(req.params.subforumId));
            if (subforum) {
                const { title, content } = req.body || {};
                return res.status(429).render('pages/forum/new-post', {
                    title: `새 게시글 작성 - ${subforum.name}`,
                    subforum: subforum,
                    error: message,
                    formData: { title, content }
                });
            }
        } catch (error) {
            console.error('요청 제한 응답 오류:', error);
        }
        return res.status(429).render('pages/error', { title: '요청이 너무 많습니다', error: { status: 429, message } });
    }
});

// 댓글 작성: 사용자 당 5분에 20개
const commentCreateLimiter = createLimiter({
    windowMs: 5 * 60 * 1000,
    limit: 20,
    message: '댓글을 너무 자주 작성하고 있습니다.'
});

// ForumService 인스턴스 생성
const forumService = new ForumService();
const seoService = new SEOService();

// 기존 category 라우트를 subforum으로 리다이렉트 (하위 호환성)
router.get('/category/:id', (req, res) => {
    res.redirect(`/forum/subforum/${req.params.id}`);
});

// 서브포럼별 게시글 목록
router.get('/subforum/:id', async (req, res) => {
    try {
        const subforumId = parseInt(req.params.id);
        // 잘못된 sort/page 값은 기본값으로 대체 (이전에는 sort 가 잘못되면 500 오류)
        const sortBy = Object.prototype.hasOwnProperty.call(ForumService.POST_SORT_COLUMNS, req.query.sort) ? req.query.sort : 'created_at'; // 기본값: 최신글 순
        const page = Math.max(1, parseInt(req.query.page) || 1);

        // 서브포럼 정보 조회
        const subforum = await forumService.getSubforumById(subforumId);
        if (!subforum) {
            return res.status(404).render('pages/error', {
                title: '서브포럼을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 서브포럼을 찾을 수 없습니다.'
                }
            });
        }

        // 게시글 목록 조회
        const postsData = await forumService.getPosts(subforumId, {
            sortBy: sortBy,
            page: page,
            limit: 20
        });

        res.render('pages/forum/subforum', {
            title: `${subforum.name} - 포럼`,
            seo: seoService.category(subforum, {
                page: page,
                totalPages: postsData.pagination.total_pages
            }),
            subforum: subforum,
            posts: postsData.posts,
            pagination: postsData.pagination,
            sortInfo: postsData.sort_info,
            sortBy: sortBy,
            currentPage: page
        });
    } catch (error) {
        console.error('서브포럼 페이지 오류:', error);
        res.status(500).render('pages/error', {
            title: '서버 오류',
            error: {
                status: 500,
                message: '서브포럼을 로드하는 중 오류가 발생했습니다.'
            }
        });
    }
});

// 게시글 작성 페이지 (로그인 필요) - 구체적인 라우트를 먼저 등록
router.get('/subforum/:subforumId/post/new', async (req, res) => {
    if (!req.user) {
        return res.redirect('/auth/login');
    }

    try {
        const subforumId = parseInt(req.params.subforumId);

        // 서브포럼 정보 조회
        const subforum = await forumService.getSubforumById(subforumId);
        if (!subforum) {
            return res.status(404).render('pages/error', {
                title: '서브포럼을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 서브포럼을 찾을 수 없습니다.'
                }
            });
        }

        res.render('pages/forum/new-post', {
            title: `새 게시글 작성 - ${subforum.name}`,
            subforum: subforum,
            error: null,
            formData: {}
        });
    } catch (error) {
        console.error('게시글 작성 페이지 오류:', error);
        res.status(500).render('pages/error', {
            title: '서버 오류',
            error: {
                status: 500,
                message: '페이지를 로드하는 중 오류가 발생했습니다.'
            }
        });
    }
});

// 게시글 작성 처리
router.post('/subforum/:subforumId/post/new',
    uploadFormFiles,
    postCreateLimiter,
    [
        body('title')
            .trim()
            .isLength({ min: 1, max: 200 })
            .withMessage('제목은 1-200자 사이여야 합니다'),
        body('content')
            .trim()
            .isLength({ min: 1, max: 50000 })
            .withMessage('내용은 1-50000자 사이여야 합니다')
    ],
    async (req, res) => {
    if (!req.user) {
        return res.redirect('/auth/login');
    }

    try {
        const errors = validationResult(req);
        const subforumId = parseInt(req.params.subforumId);
        const { title, content } = req.body;

        // 서브포럼 정보 조회
        const subforum = await forumService.getSubforumById(subforumId);
        if (!subforum) {
            return res.status(404).render('pages/error', {
                title: '서브포럼을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 서브포럼을 찾을 수 없습니다.'
                }
            });
        }

        if (!errors.isEmpty() || req.uploadError) {
            return res.render('pages/forum/new-post', {
                title: `새 게시글 작성 - ${subforum.name}`,
                subforum: subforum,
                error: req.uploadError || errors.array()[0].msg,
                formData: { title, content }
            });
        }

        const userId = req.user.id;

        // 게시글 생성
        const postId = await forumService.createPost(userId, subforumId, title, content);

        // 첨부파일 처리
        if (req.files && req.files.length > 0) {
            console.log(`${req.files.length}개의 첨부파일 처리 중...`);

            for (const file of req.files) {
                try {
                    await forumService.saveAttachment(postId, subforumId, file);
                    console.log(`첨부파일 저장 완료: ${file.originalname}`);
                } catch (attachError) {
                    console.error('첨부파일 저장 실패:', attachError);
                    // 첨부파일 저장 실패는 게시글 생성을 막지 않음
                }
            }
        }

        // 생성된 게시글로 리다이렉트
        res.redirect(`/forum/subforum/${subforumId}/post/${postId}`);
    } catch (error) {
        console.error('게시글 작성 오류:', error);
        const subforumId = parseInt(req.params.subforumId);
        const { title, content } = req.body;

        try {
            const subforum = await forumService.getSubforumById(subforumId);
            res.render('pages/forum/new-post', {
                title: `새 게시글 작성 - ${subforum?.name || ''}`,
                subforum: subforum,
                error: '게시글 작성 중 오류가 발생했습니다.',
                formData: { title, content }
            });
        } catch (renderError) {
            res.status(500).render('pages/error', {
                title: '서버 오류',
                error: {
                    status: 500,
                    message: '게시글 작성 중 오류가 발생했습니다.'
                }
            });
        }
    }
});

// 게시글 상세 보기
router.get('/subforum/:subforumId/post/:postId', async (req, res) => {
    try {
        const postId = parseInt(req.params.postId);
        const subforumId = parseInt(req.params.subforumId);

        // 서브포럼 정보 조회
        const subforum = await forumService.getSubforumById(subforumId);
        if (!subforum) {
            return res.status(404).render('pages/error', {
                title: '서브포럼을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 서브포럼을 찾을 수 없습니다.'
                }
            });
        }

        // 게시글 조회
        const post = await forumService.getPost(postId, subforumId);
        if (!post) {
            return res.status(404).render('pages/error', {
                title: '게시글을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 게시글을 찾을 수 없습니다.'
                }
            });
        }

        // 댓글 목록 조회
        const comments = await forumService.getComments(postId, subforumId);

        res.render('pages/forum/post', {
            title: post.title,
            seo: seoService.post({ post, subforum }),
            subforum: subforum,
            post: post,
            comments: comments,
            user: req.user || null
        });
    } catch (error) {
        console.error('게시글 페이지 오류:', error);
        res.status(500).render('pages/error', {
            title: '서버 오류',
            error: {
                status: 500,
                message: '게시글을 로드하는 중 오류가 발생했습니다.'
            }
        });
    }
});

// 게시글 수정 페이지 (작성자만)
router.get('/subforum/:subforumId/post/:postId/edit', async (req, res) => {
    if (!req.user) {
        return res.redirect('/auth/login');
    }

    try {
        const postId = parseInt(req.params.postId);
        const subforumId = parseInt(req.params.subforumId);

        // 서브포럼 정보 조회
        const subforum = await forumService.getSubforumById(subforumId);
        if (!subforum) {
            return res.status(404).render('pages/error', {
                title: '서브포럼을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 서브포럼을 찾을 수 없습니다.'
                }
            });
        }

        // 게시글 조회 (조회수 증가 안함)
        const post = await forumService.getPost(postId, subforumId, false);
        if (!post) {
            return res.status(404).render('pages/error', {
                title: '게시글을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 게시글을 찾을 수 없습니다.'
                }
            });
        }

        // 작성자 권한 확인
        if (post.user_id !== req.user.id) {
            return res.status(403).render('pages/error', {
                title: '권한이 없습니다',
                error: {
                    status: 403,
                    message: '게시글 수정 권한이 없습니다.'
                }
            });
        }

        res.render('pages/forum/edit-post', {
            title: `게시글 수정 - ${post.title}`,
            subforum: subforum,
            post: post,
            error: null
        });
    } catch (error) {
        console.error('게시글 수정 페이지 오류:', error);
        res.status(500).render('pages/error', {
            title: '서버 오류',
            error: {
                status: 500,
                message: '페이지를 로드하는 중 오류가 발생했습니다.'
            }
        });
    }
});

// 게시글 수정 처리
router.post('/subforum/:subforumId/post/:postId/edit',
    uploadFormFiles,
    [
        body('title')
            .trim()
            .isLength({ min: 1, max: 200 })
            .withMessage('제목은 1-200자 사이여야 합니다'),
        body('content')
            .trim()
            .isLength({ min: 1, max: 50000 })
            .withMessage('내용은 1-50000자 사이여야 합니다')
    ],
    async (req, res) => {
    if (!req.user) {
        return res.redirect('/auth/login');
    }

    try {
        const errors = validationResult(req);
        const postId = parseInt(req.params.postId);
        const subforumId = parseInt(req.params.subforumId);
        const { title, content } = req.body;

        // 서브포럼 정보 조회
        const subforum = await forumService.getSubforumById(subforumId);
        if (!subforum) {
            return res.status(404).render('pages/error', {
                title: '서브포럼을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 서브포럼을 찾을 수 없습니다.'
                }
            });
        }

        // 게시글 조회 (조회수 증가 안함)
        const post = await forumService.getPost(postId, subforumId, false);
        if (!post) {
            return res.status(404).render('pages/error', {
                title: '게시글을 찾을 수 없습니다',
                error: {
                    status: 404,
                    message: '요청하신 게시글을 찾을 수 없습니다.'
                }
            });
        }

        if (post.user_id !== req.user.id) {
            return res.status(403).render('pages/error', {
                title: '권한이 없습니다',
                error: {
                    status: 403,
                    message: '게시글 수정 권한이 없습니다.'
                }
            });
        }

        if (!errors.isEmpty() || req.uploadError) {
            return res.render('pages/forum/edit-post', {
                title: `게시글 수정 - ${post.title}`,
                subforum: subforum,
                post: { ...post, title, content },
                error: req.uploadError || errors.array()[0].msg
            });
        }

        const userId = req.user.id;

        // 게시글 수정
        await forumService.updatePost(postId, subforumId, userId, title, content);

        // 새로운 첨부파일 처리
        if (req.files && req.files.length > 0) {
            console.log(`${req.files.length}개의 새 첨부파일 처리 중...`);

            for (const file of req.files) {
                try {
                    await forumService.saveAttachment(postId, subforumId, file);
                    console.log(`첨부파일 저장 완료: ${file.originalname}`);
                } catch (attachError) {
                    console.error('첨부파일 저장 실패:', attachError);
                    // 첨부파일 저장 실패는 게시글 수정을 막지 않음
                }
            }
        }

        // 수정된 게시글로 리다이렉트
        res.redirect(`/forum/subforum/${subforumId}/post/${postId}`);
    } catch (error) {
        console.error('게시글 수정 오류:', error);

        if (error.status === 403 || error.status === 404) {
            return res.status(error.status).render('pages/error', {
                title: error.status === 403 ? '권한이 없습니다' : '게시글을 찾을 수 없습니다',
                error: { status: error.status, message: error.message }
            });
        }

        try {
            const postId = parseInt(req.params.postId);
            const subforumId = parseInt(req.params.subforumId);
            const { title, content } = req.body;

            const subforum = await forumService.getSubforumById(subforumId);
            const post = await forumService.getPost(postId, subforumId, false);

            res.render('pages/forum/edit-post', {
                title: `게시글 수정 - ${post?.title || ''}`,
                subforum: subforum,
                post: { ...post, title, content },
                error: error.message || '게시글 수정 중 오류가 발생했습니다.'
            });
        } catch (renderError) {
            res.status(500).render('pages/error', {
                title: '서버 오류',
                error: {
                    status: 500,
                    message: '게시글 수정 중 오류가 발생했습니다.'
                }
            });
        }
    }
});

// 게시글 삭제 처리
router.post('/subforum/:subforumId/post/:postId/delete', async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ error: '로그인이 필요합니다.' });
    }

    try {
        const postId = parseInt(req.params.postId);
        const subforumId = parseInt(req.params.subforumId);
        const userId = req.user.id;

        // 모더레이터 권한 확인 (AuthService에서 확인)
        const isModerator = req.user.role === 'moderator' || req.user.role === 'super_admin';

        // 게시글 삭제
        await forumService.deletePost(postId, subforumId, userId, isModerator);

        res.json({ success: true, message: '게시글이 삭제되었습니다.' });
    } catch (error) {
        console.error('게시글 삭제 오류:', error);
        res.status(error.status || 500).json({ error: error.message || '게시글 삭제 중 오류가 발생했습니다.' });
    }
});

// 댓글 작성 처리
router.post('/subforum/:subforumId/post/:postId/comment', commentCreateLimiter, [
    body('content')
        .trim()
        .isLength({ min: 1, max: 5000 })
        .withMessage('댓글은 1-5000자 사이여야 합니다')
], async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ error: '로그인이 필요합니다.' });
    }

    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ error: errors.array()[0].msg });
        }

        const postId = parseInt(req.params.postId);
        const subforumId = parseInt(req.params.subforumId);
        const { content } = req.body;
        const userId = req.user.id;

        // 댓글 생성
        const commentId = await forumService.createComment(userId, postId, subforumId, content);
        await forumService.updatePostLastCommentTime(postId, subforumId);

        res.json({ success: true, message: '댓글이 작성되었습니다.', commentId: commentId });
    } catch (error) {
        console.error('댓글 작성 오류:', error);
        res.status(error.status || 500).json({ error: error.message || '댓글 작성 중 오류가 발생했습니다.' });
    }
});

// 댓글 수정 처리
router.put('/subforum/:subforumId/comment/:commentId', [
    body('content')
        .trim()
        .isLength({ min: 1, max: 5000 })
        .withMessage('댓글은 1-5000자 사이여야 합니다')
], async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ error: '로그인이 필요합니다.' });
    }

    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ error: errors.array()[0].msg });
        }

        const commentId = parseInt(req.params.commentId);
        const subforumId = parseInt(req.params.subforumId);
        const { content } = req.body;
        const userId = req.user.id;

        // 댓글 수정
        await forumService.updateComment(commentId, subforumId, userId, content);

        res.json({ success: true, message: '댓글이 수정되었습니다.' });
    } catch (error) {
        console.error('댓글 수정 오류:', error);
        res.status(error.status || 500).json({ error: error.message || '댓글 수정 중 오류가 발생했습니다.' });
    }
});

// 댓글 삭제 처리
router.delete('/subforum/:subforumId/comment/:commentId', async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ error: '로그인이 필요합니다.' });
    }

    try {
        const commentId = parseInt(req.params.commentId);
        const subforumId = parseInt(req.params.subforumId);
        const userId = req.user.id;

        // 모더레이터 권한 확인
        const isModerator = req.user.role === 'moderator' || req.user.role === 'super_admin';

        // 댓글 삭제
        await forumService.deleteComment(commentId, subforumId, userId, isModerator);

        res.json({ success: true, message: '댓글이 삭제되었습니다.' });
    } catch (error) {
        console.error('댓글 삭제 오류:', error);
        res.status(error.status || 500).json({ error: error.message || '댓글 삭제 중 오류가 발생했습니다.' });
    }
});

// 첨부파일 다운로드
router.get('/subforum/:subforumId/attachment/:attachmentId', async (req, res) => {
    try {
        const attachmentId = parseInt(req.params.attachmentId);
        const subforumId = parseInt(req.params.subforumId);

        const attachment = await forumService.getAttachmentData(attachmentId, subforumId);

        if (!attachment) {
            return res.status(404).json({ error: '첨부파일을 찾을 수 없습니다.' });
        }

        // 파일 헤더 설정
        res.set({
            'Content-Type': attachment.mime_type,
            'Content-Length': attachment.file_size,
            'Content-Disposition': `inline; filename="${encodeURIComponent(attachment.original_filename)}"`
        });

        // 파일 데이터 전송
        res.send(attachment.file_data);
    } catch (error) {
        console.error('첨부파일 다운로드 오류:', error);
        res.status(500).json({ error: '첨부파일 다운로드 중 오류가 발생했습니다.' });
    }
});

// 첨부파일 삭제
router.delete('/subforum/:subforumId/attachment/:attachmentId', async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ error: '로그인이 필요합니다.' });
    }

    try {
        const attachmentId = parseInt(req.params.attachmentId);
        const subforumId = parseInt(req.params.subforumId);

        // 첨부파일 정보 조회 (권한 확인용)
        const attachment = await forumService.getAttachmentData(attachmentId, subforumId);
        if (!attachment) {
            return res.status(404).json({ error: '첨부파일을 찾을 수 없습니다.' });
        }

        // 게시글 작성자 확인
        const forumDB = await forumService.dbManager.getForumDB(subforumId);
        const post = await forumService.dbManager.getQuery(
            forumDB,
            'SELECT user_id FROM posts WHERE id = (SELECT post_id FROM attachments WHERE id = ?)',
            [attachmentId]
        );

        if (!post || (post.user_id !== req.user.id && req.user.role !== 'moderator' && req.user.role !== 'super_admin')) {
            return res.status(403).json({ error: '첨부파일 삭제 권한이 없습니다.' });
        }

        // 첨부파일 삭제
        const success = await forumService.deleteAttachment(attachmentId, subforumId);

        if (success) {
            res.json({ success: true, message: '첨부파일이 삭제되었습니다.' });
        } else {
            res.status(500).json({ error: '첨부파일 삭제에 실패했습니다.' });
        }
    } catch (error) {
        console.error('첨부파일 삭제 오류:', error);
        res.status(500).json({ error: '첨부파일 삭제 중 오류가 발생했습니다.' });
    }
});

// 검색 페이지
// 마크다운 미리보기: 게시글 본문과 같은 renderMarkdown(marked + DOMPurify) 결과를 돌려준다.
// POST 이므로 전역 CSRF 검사와 로그인 검사(checkRoutePermission)를 거친다.
const previewLimiter = createLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    message: '미리보기 요청이 너무 많습니다.'
});

router.post('/preview', previewLimiter, (req, res) => {
    if (!req.user) {
        return res.status(401).json({ error: '로그인이 필요합니다.' });
    }
    const content = req.body && typeof req.body.content === 'string' ? req.body.content : '';
    if (content.length > 50000) {
        return res.status(413).json({ error: '내용이 너무 깁니다. (최대 50000자)' });
    }
    res.json({ html: renderMarkdown(content) });
});

router.get('/search', async (req, res) => {
    try {
        const query = req.query.q || '';
        const subforumId = req.query.subforum ? parseInt(req.query.subforum) : null;
        const sortBy = req.query.sort || 'relevance';
        const page = Math.max(1, parseInt(req.query.page) || 1);

        // 서브포럼 목록 조회 (필터 옵션용)
        const subforums = await forumService.getSubforums();

        let searchResults = null;
        let selectedSubforum = null;

        if (query.trim().length > 0) {
            // 검색 실행
            searchResults = await forumService.searchPosts(query, {
                subforumId: subforumId,
                page: page,
                limit: 20,
                sortBy: sortBy
            });

            // 선택된 서브포럼 정보 조회
            if (subforumId) {
                selectedSubforum = await forumService.getSubforumById(subforumId);
            }
        }

        res.render('pages/forum/search', {
            title: query ? `"${query}" 검색 결과` : '포럼 검색',
            seo: seoService.search(query),
            query: query,
            subforums: subforums,
            selectedSubforum: selectedSubforum,
            searchResults: searchResults,
            sortBy: sortBy,
            currentPage: page
        });
    } catch (error) {
        console.error('검색 페이지 오류:', error);
        res.status(500).render('pages/error', {
            title: '서버 오류',
            error: {
                status: 500,
                message: '검색 중 오류가 발생했습니다.'
            }
        });
    }
});

// 검색 제안어 API
router.get('/search/suggestions', async (req, res) => {
    try {
        const query = req.query.q || '';

        if (query.trim().length < 2) {
            return res.json({ suggestions: [] });
        }

        const suggestions = await forumService.getSearchSuggestions(query, 5);
        res.json({ suggestions: suggestions });
    } catch (error) {
        console.error('검색 제안어 API 오류:', error);
        res.status(500).json({ error: '검색 제안어 조회 중 오류가 발생했습니다.' });
    }
});

// 파일 업로드 에러 처리 미들웨어
router.use(handleUploadError);

module.exports = router;