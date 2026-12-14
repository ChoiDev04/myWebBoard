// express mmodule 불러오기
const express = require('express');
const fs = require('fs');
const path = require('path');
// 라우터 생성
const router = express.Router();

// 기본 이모티콘 목록 로드 (public/images/emoticons/emoticons.json)
const emoticonMap = new Map();
const emoticonUrlSet = new Set();
try {
   const emoJsonPath = path.join(__dirname, '..', 'public', 'images', 'emoticons', 'emoticons.json');
   const emoData = JSON.parse(fs.readFileSync(emoJsonPath, 'utf8'));
   for (const cat of emoData.categories || []) {
      for (const item of cat.items || []) {
         emoticonMap.set(item.code, item);
         emoticonUrlSet.add(item.url);
      }
   }
} catch (err) {
   console.error('이모티콘 메타데이터 로드 오류:', err);
}

// 로그인 여부 확인
function requireLogin(req, res, next) {
   if (!req.session.userid) {
      return res.redirect('/users/login');
   }
   next();
}
router.use(requireLogin);

// 클라이언트 IPv4 추출 (reg_ip)
function getClientIp(req) {
   let ip = req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || '';
   if (Array.isArray(ip)) ip = ip[0];
   if (typeof ip === 'string') {
      ip = ip.split(',')[0].trim();
      if (ip.startsWith('::ffff:')) ip = ip.slice(7);
      if (ip === '::1') ip = '127.0.0.1'; // 루프백
   }
   return ip.slice(0, 15);
}

// IP 앞 2개 반환 (예: 123.123)
function formatShortIp(ip) {
   if (!ip) return '';
   const parts = ip.split('.');
   if (parts.length >= 2) {
      return `${parts[0]}.${parts[1]}`;
   }
   return ip;
}

// 작성자 표시용 이름, 프로필 이모지 및 중복 시 IP 세팅
function attachAuthorInfo(row) {
   row.authorName = row.author_name || row.userid;
   row.authorEmoji = row.author_emoji || '';
   const shortIp = formatShortIp(row.reg_ip);
   row.authorIp = Number(row.name_cnt) > 1 && shortIp ? shortIp : '';
   return row;
}

// 추천/비추천 점수 및 인기글 여부 세팅
const POPULAR_THRESHOLD = 5;
function attachVoteInfo(row) {
   row.upCount = Number(row.up_count || 0);
   row.downCount = Number(row.down_count || 0);
   row.voteScore = row.upCount - row.downCount;
   row.isPopular = row.voteScore >= POPULAR_THRESHOLD;
   return row;
}

// 목록 필터/정렬/검색 쿼리스트링 생성
function buildListQuery({ mode, sort, type, q }) {
   const params = new URLSearchParams();
   if (mode === 'popular') params.set('mode', 'popular');
   if (sort === 'votes') params.set('sort', 'votes');
   if (q) {
      params.set('type', type || 'all');
      params.set('q', q);
   }
   const str = params.toString();
   return str ? `?${str}` : '';
}

// 댓글 단일 이모지 판정 (100x100)
function isSingleEmoji(str) {
   if (typeof str !== 'string') return false;
   const trimmed = str.trim();
   if (!trimmed || trimmed.length > 32) return false;
   const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });
   if ([...segmenter.segment(trimmed)].length !== 1) return false;
   return /^(\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3)/u.test(trimmed);
}

// GIF URL 공유 링크 추출
function extractDirectGifUrl(str) {
   if (typeof str !== 'string') return '';
   const trimmed = str.trim();
   if (!trimmed || /\s/.test(trimmed)) return '';
   let parsed;
   try {
      parsed = new URL(trimmed);
   } catch {
      return '';
   }
   if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
   // tenor.com 단축 링크(예: https://tenor.com/xxx.gif)는 HTML 페이지로 리다이렉트되므로 직접 이미지에서 제외
   const isTenorPageHost = parsed.hostname === 'tenor.com' || parsed.hostname === 'www.tenor.com';
   if (!isTenorPageHost && /\.gif$/i.test(parsed.pathname)) {
      return parsed.href;
   }
   if ((parsed.hostname === 'giphy.com' || parsed.hostname === 'www.giphy.com') && parsed.pathname.startsWith('/gifs/')) {
      const lastSeg = parsed.pathname.split('/').filter(Boolean).pop() || '';
      const id = lastSeg.split('-').pop();
      if (id && /^[A-Za-z0-9]+$/.test(id)) {
         return `https://media.giphy.com/media/${id}/giphy.gif`;
      }
   }
   return '';
}

// Tenor 공유 링크 GIF 이미지 URL로 변환
async function resolveGifContent(rawText) {
   const trimmed = rawText.trim();
   if (!trimmed || /\s/.test(trimmed)) return trimmed;

   const direct = extractDirectGifUrl(trimmed);
   if (direct) return direct;

   let parsed;
   try {
      parsed = new URL(trimmed);
   } catch {
      return trimmed;
   }
   if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
       (parsed.hostname === 'tenor.com' || parsed.hostname === 'www.tenor.com') &&
       parsed.pathname.length > 1) {
      try {
         const controller = new AbortController();
         const timer = setTimeout(() => controller.abort(), 4000);
         const res = await fetch(parsed.href, {
            signal: controller.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' }
         });
         clearTimeout(timer);
         if (res.ok) {
            const html = await res.text();
            const m = html.match(/property=["']og:image["'][^>]+content=["'](https:\/\/(?:media\d*|c)\.tenor\.com\/[^"']+\.gif)["']/i)
               || html.match(/content=["'](https:\/\/(?:media\d*|c)\.tenor\.com\/[^"']+\.gif)["'][^>]+property=["']og:image["']/i);
            if (m && m[1]) return m[1];
         }
      } catch {
         // 네트워크 오류/시간 초과 시 원문 유지
      }
   }
   return trimmed;
}

// 댓글 표시 타입 및 작성자 정보 세팅
function decorateComment(row, currentUserId) {
   attachAuthorInfo(row);
   row.isCommentAuthor = currentUserId === row.userid;

   const trimmed = typeof row.content === 'string' ? row.content.trim() : '';
   const emoMatch = trimmed.match(/^:emo:([A-Za-z0-9_]+\/[A-Za-z0-9_]+):$/);
   if (emoMatch && emoticonMap.has(emoMatch[1])) {
      const emo = emoticonMap.get(emoMatch[1]);
      row.displayType = 'sticker';
      row.stickerUrl = emo.url;
      row.stickerLabel = emo.label;
      row.gifUrl = '';
      return row;
   }

   const gifUrl = extractDirectGifUrl(row.content);
   if (isSingleEmoji(row.content)) {
      row.displayType = 'emoji';
      row.gifUrl = '';
   } else if (gifUrl) {
      row.displayType = 'gif';
      row.gifUrl = gifUrl;
   } else {
      row.displayType = 'text';
      row.gifUrl = '';
   }
   return row;
}

// 댓글 + 답글 트리 순서 정렬 (depth 최대 4단계)
function buildCommentTree(rows) {
   const byParent = new Map();
   const validIds = new Set(rows.map((r) => r.idx));

   for (const row of rows) {
      const pid = row.parent_idx && validIds.has(row.parent_idx) ? row.parent_idx : 0;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(row);
   }

   const ordered = [];
   function walk(parentId, depth) {
      const children = byParent.get(parentId) || [];
      for (const item of children) {
         item.depth = Math.min(depth, 4);
         ordered.push(item);
         walk(item.idx, depth + 1);
      }
   }
   walk(0, 0);
   return ordered;
}

function sanitizeReturnQuery(raw) {
   if (typeof raw !== 'string') return '';
   if (!raw.startsWith('?') || /[\r\n]/.test(raw)) return '';
   return raw;
}

// 외부 이미지 / GIF URL 정규화
async function resolveMediaUrl(rawUrl) {
   if (typeof rawUrl !== 'string') return '';
   const trimmed = rawUrl.trim();
   if (!trimmed || /\s/.test(trimmed)) return '';

   let parsed;
   try {
      parsed = new URL(trimmed);
   } catch {
      return '';
   }
   if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';

   // Imgur 단일 이미지 공유 링크
   if ((parsed.hostname === 'imgur.com' || parsed.hostname === 'www.imgur.com')) {
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length === 1 && /^[A-Za-z0-9]+$/.test(segs[0])) {
         return `https://i.imgur.com/${segs[0]}.png`;
      }
   }

   // Tenor / Giphy 링크 변환 재활용
   const resolvedGif = await resolveGifContent(trimmed);
   return resolvedGif;
}

// Quill Delta JSON 여부 판정
function parseQuillDelta(rawContent) {
   if (typeof rawContent !== 'string') return null;
   try {
      const parsed = JSON.parse(rawContent);
      if (parsed && Array.isArray(parsed.ops)) {
         return parsed;
      }
   } catch {
      return null;
   }
   return null;
}

// 게시글 본문 검증 (Delta JSON의 Base64/위험 프로토콜 차단 및 TEXT 용량 제한 확인)
function validateBoardContent(rawContent) {
   if (typeof rawContent !== 'string' || !rawContent.trim()) {
      return { ok: false, msg: '내용이 입력되지 않았습니다.' };
   }

   const parsed = parseQuillDelta(rawContent);
   if (parsed) {
      let hasContent = false;
      const cleanOps = [];

      for (const op of parsed.ops) {
         if (!op || typeof op !== 'object') continue;
         const nextOp = { ...op };

         if (typeof op.insert === 'string') {
            if (op.insert.trim().length > 0) hasContent = true;
         } else if (op.insert && typeof op.insert === 'object') {
            if (typeof op.insert.image === 'string') {
               if (emoticonUrlSet.has(op.insert.image)) {
                  nextOp.insert = { image: op.insert.image };
                  hasContent = true;
               } else {
                  let imgUrl;
                  try {
                     imgUrl = new URL(op.insert.image);
                  } catch {
                     return { ok: false, msg: '올바르지 않은 이미지 URL이 포함되어 있습니다.' };
                  }
                  if (imgUrl.protocol !== 'http:' && imgUrl.protocol !== 'https:') {
                     return { ok: false, msg: '외부 http/https 이미지 URL만 삽입할 수 있습니다.' };
                  }
                  nextOp.insert = { image: imgUrl.href };
                  hasContent = true;
               }
            } else {
               continue;
            }
         } else {
            continue;
         }

         if (nextOp.attributes && typeof nextOp.attributes === 'object') {
            const attrs = { ...nextOp.attributes };
            if (typeof attrs.link === 'string') {
               try {
                  const linkUrl = new URL(attrs.link);
                  if (!['http:', 'https:', 'mailto:'].includes(linkUrl.protocol)) {
                     delete attrs.link;
                  }
               } catch {
                  delete attrs.link;
               }
            }
            nextOp.attributes = attrs;
         }

         cleanOps.push(nextOp);
      }

      if (!hasContent) {
         return { ok: false, msg: '내용이 입력되지 않았습니다.' };
      }

      const serialized = JSON.stringify({ ops: cleanOps });
      if (Buffer.byteLength(serialized, 'utf8') > 60000) {
         return { ok: false, msg: '게시글 용량이 너무 큽니다. 내용을 줄여서 작성해 주세요.' };
      }
      return { ok: true, content: serialized };
   }

   if (Buffer.byteLength(rawContent, 'utf8') > 60000) {
      return { ok: false, msg: '게시글 용량이 너무 큽니다. 내용을 줄여서 작성해 주세요.' };
   }
   return { ok: true, content: rawContent };
}

// 라우터 설정
router.route('/write')
   .get((req, res) => {
      res.render('write', {
         userid: req.session.userid,
         authorName: req.session.name || req.session.userid
      });
   })
   .post(async (req, res) => {
      // 세션에서 로그인한 사용자 아이디 가져오기
      const userid = req.session.userid;
      const regIp = getClientIp(req);

      // post data 가져오기
      const { title, content } = req.body || {};
      if (!title || !content) {
         return res.status(400).send('필수값이 입력되지 않았습니다.');
      }

      const checked = validateBoardContent(content);
      if (!checked.ok) {
         return res.status(400).render('write_res', { error: true, msg: checked.msg });
      }

      // mysql 연결 불러오기
      let dbConn = require('../db/dbConnect');

      // 글 등록
      try {
         let sql = 'INSERT INTO board VALUES(NULL, ?, ?, ?, 0, now(), ?)';
         let [results] = await dbConn.query(sql, [userid, title, checked.content, regIp]);
         console.log('글쓰기 성공', results.insertId);
         return res.redirect('/board/list');
      } catch (err) {
         console.error('쿼리 실행 오류:', err);
         return res.status(500).render('write_res', { error: true, msg: '글등록 오류입니다.' });
      }
   });

// 에디터 외부 이미지/GIF URL 변환 API
router.route('/resolve-media')
   .post(async (req, res) => {
      const rawUrl = req.body?.url;
      const resolved = await resolveMediaUrl(rawUrl);
      if (!resolved) {
         return res.status(400).json({ error: '올바른 외부 이미지 또는 GIF URL(http/https)을 입력해 주세요.' });
      }
      return res.json({ url: resolved });
   });

// 리스트 페이지
router.route('/list{/*page}') // 선택적 파라메터로 page값 받기
   .get(async (req, res) => {
      let rawPage = Array.isArray(req.params.page) ? req.params.page[0] : req.params.page;
      let page = Number(rawPage) || 0; // page가 없으면 0

      // 필터(전체글/인기글), 정렬(등록순/추천순), 검색(제목+내용/제목/내용)
      const mode = req.query.mode === 'popular' ? 'popular' : 'all';
      const sort = req.query.sort === 'votes' ? 'votes' : 'recent';
      const allowedTypes = ['all', 'title', 'content'];
      const type = allowedTypes.includes(req.query.type) ? req.query.type : 'all';
      const keyword = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      const whereClauses = [];
      const whereParams = [];
      if (keyword) {
         const likeKeyword = `%${keyword}%`;
         if (type === 'title') {
            whereClauses.push('b.title LIKE ?');
            whereParams.push(likeKeyword);
         } else if (type === 'content') {
            whereClauses.push('b.content LIKE ?');
            whereParams.push(likeKeyword);
         } else {
            whereClauses.push('(b.title LIKE ? OR b.content LIKE ?)');
            whereParams.push(likeKeyword, likeKeyword);
         }
      }

      if (mode === 'popular') {
         whereClauses.push('(COALESCE(v.up_count, 0) - COALESCE(v.down_count, 0)) >= ?');
         whereParams.push(POPULAR_THRESHOLD);
      }

      const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';
      const orderSql = sort === 'votes'
         ? 'ORDER BY (COALESCE(v.up_count, 0) - COALESCE(v.down_count, 0)) DESC, b.idx DESC'
         : 'ORDER BY b.idx DESC';

      const voteJoinSql = `LEFT JOIN (
         SELECT board_idx,
                SUM(CASE WHEN vote_type = 'up' THEN 1 ELSE 0 END) AS up_count,
                SUM(CASE WHEN vote_type = 'down' THEN 1 ELSE 0 END) AS down_count
         FROM board_vote
         GROUP BY board_idx
      ) v ON b.idx = v.board_idx`;

      // db 연결
      let dbConn = require('../db/dbConnect');
      // 전체 글의 수 확인
      let totalCount = 0; // 전체 글 수
      let pageCount = 10; // 페이지당 글 수
      let totalPage = 0; // 전체 페이지 수
      let offset = 0; // 페이지의 첫 글의 위치
      try {
         let sql = `SELECT COUNT(*) AS cnt FROM board b ${voteJoinSql}${whereSql}`;
         let [results] = await dbConn.query(sql, whereParams);
         totalCount = results[0].cnt;
         totalPage = Math.ceil(totalCount / pageCount);
         if (totalPage === 0) {
            page = 0;
         } else {
            if (page < 0) page = 0;
            if (page >= totalPage) page = totalPage - 1;
         }
         offset = page * pageCount;
      } catch (err) {
         console.error('전체 글 개수 조회 오류:', err);
         return res.status(400).send('게시판 목록 조회 오류');
      }

      // 해당 페이지 글 목록 불러오기 (작성자 이름 + 프로필 이모지 + 동명이인 수 + 추천/비추천 수 + 댓글 수 조회)
      try {
         let sql = `SELECT b.idx, b.userid, b.title, b.reg_date, b.hit, b.reg_ip,
                           u.name AS author_name,
                           u.profile_emoji AS author_emoji,
                           (SELECT COUNT(*) FROM user u2 WHERE u2.name = u.name) AS name_cnt,
                           COALESCE(v.up_count, 0) AS up_count,
                           COALESCE(v.down_count, 0) AS down_count,
                           (SELECT COUNT(*) FROM board_comment c WHERE c.board_idx = b.idx) AS comment_count
                    FROM board b
                    LEFT JOIN user u ON b.userid = u.userid
                    ${voteJoinSql}${whereSql}
                    ${orderSql} LIMIT ?, ?`;
         let [rows] = await dbConn.query(sql, [...whereParams, offset, pageCount]);
         rows = rows.map((row) => {
            row.commentCount = Number(row.comment_count || 0);
            return attachVoteInfo(attachAuthorInfo(row));
         });

         const listQuery = buildListQuery({ mode, sort, type, q: keyword });
         const allModeUrl = `/board/list${buildListQuery({ mode: 'all', sort, type, q: keyword })}`;
         const popularModeUrl = `/board/list${buildListQuery({ mode: 'popular', sort, type, q: keyword })}`;
         const resetSearchUrl = `/board/list${buildListQuery({ mode, sort, type: 'all', q: '' })}`;

         return res.render('list', {
            rows: rows,
            page: page,
            totalPage: totalPage,
            totalCount: totalCount,
            mode: mode,
            sort: sort,
            type: type,
            q: keyword,
            listQuery: listQuery,
            allModeUrl: allModeUrl,
            popularModeUrl: popularModeUrl,
            resetSearchUrl: resetSearchUrl
         });
      } catch (err) {
         console.error(`${page} 페이지 글목록 조회 오류:`, err);
         return res.status(400).send('게시판 목록 조회 오류');
      }

   });

// 글 보기
router.route('/view/:idx')
   .get(async (req, res) => {
      // 글번호 파라메터 받기
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).send('잘못된 글 번호입니다.');

      let page = Number(req.query.page) || 0;
      if (page < 0) page = 0;

      const mode = req.query.mode === 'popular' ? 'popular' : 'all';
      const sort = req.query.sort === 'votes' ? 'votes' : 'recent';
      const allowedTypes = ['all', 'title', 'content'];
      const type = allowedTypes.includes(req.query.type) ? req.query.type : 'all';
      const keyword = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      let backUrl = (page > 0 ? `/board/list/${page}` : '/board/list') + buildListQuery({ mode, sort, type, q: keyword });

      const viewParams = new URLSearchParams();
      if (page > 0) viewParams.set('page', String(page));
      if (mode === 'popular') viewParams.set('mode', 'popular');
      if (sort === 'votes') viewParams.set('sort', 'votes');
      if (keyword) {
         viewParams.set('type', type);
         viewParams.set('q', keyword);
      }
      const viewQuery = viewParams.toString() ? `?${viewParams.toString()}` : '';

      // db 연결
      let dbConn = require('../db/dbConnect');

      try {
         // 해당 글 불러오기 (작성자 이름 + 프로필 이모지 + 동명이인 수 + 추천/비추천 수 조회)
         let sql = `SELECT b.*, u.name AS author_name,
                           u.profile_emoji AS author_emoji,
                           (SELECT COUNT(*) FROM user u2 WHERE u2.name = u.name) AS name_cnt,
                           (SELECT COUNT(*) FROM board_vote v WHERE v.board_idx = b.idx AND v.vote_type = 'up') AS up_count,
                           (SELECT COUNT(*) FROM board_vote v WHERE v.board_idx = b.idx AND v.vote_type = 'down') AS down_count
                    FROM board b
                    LEFT JOIN user u ON b.userid = u.userid
                    WHERE b.idx = ?`;
         let [rows] = await dbConn.query(sql, [idx]);
         if (rows.length == 0) return res.status(404).send('글이 존재하지 않습니다.');

         const isAuthor = req.session.userid === rows[0].userid;

         // 댓글 작성/삭제 직후 리다이렉트된 경우 조회수 중복 증가 방지
         const skipHit = req.session.skipHitIdx === idx;
         if (skipHit) delete req.session.skipHitIdx;

         // 작성자가 아닌 경우에만 조회수 증가
         if (!isAuthor && !skipHit) {
            await dbConn.query('UPDATE board SET hit = hit + 1 WHERE idx = ?', [idx]);
            rows[0].hit = Number(rows[0].hit || 0) + 1;
         }

         // 현재 사용자의 추천/비추천 여부 확인
         let [myVotes] = await dbConn.query(
            'SELECT vote_type FROM board_vote WHERE board_idx = ? AND userid = ?',
            [idx, req.session.userid]
         );
         const votedUp = myVotes.some((v) => v.vote_type === 'up');
         const votedDown = myVotes.some((v) => v.vote_type === 'down');

         // 댓글 목록 조회 (작성자 이름 + 프로필 이모지 + 동명이인 수)
         let [commentRows] = await dbConn.query(
            `SELECT c.idx, c.board_idx, c.parent_idx, c.userid, c.content, c.reg_date, c.reg_ip,
                    u.name AS author_name,
                    u.profile_emoji AS author_emoji,
                    (SELECT COUNT(*) FROM user u2 WHERE u2.name = u.name) AS name_cnt
             FROM board_comment c
             LEFT JOIN user u ON c.userid = u.userid
             WHERE c.board_idx = ?
             ORDER BY c.idx ASC`,
            [idx]
         );
         const comments = buildCommentTree(
            commentRows.map((c) => decorateComment(c, req.session.userid))
         );

         // 본문 형식 판별 (Quill Delta JSON vs 기존 일반 텍스트)
         const deltaObj = parseQuillDelta(rows[0].content);
         const isDelta = Boolean(deltaObj);
         const deltaJson = isDelta ? JSON.stringify(deltaObj).replace(/</g, '\\u003c') : '';
         attachVoteInfo(attachAuthorInfo(rows[0]));

         return res.render('view', {
            row: rows[0],
            page: page,
            isAuthor: isAuthor,
            backUrl: backUrl,
            viewQuery: viewQuery,
            votedUp: votedUp,
            votedDown: votedDown,
            comments: comments,
            isDelta: isDelta,
            deltaJson: deltaJson
         });
      } catch (err) {
         console.error(`${idx} 번호글 조회 오류:`, err);
         return res.status(400).send('글 조회 오류');
      }
   });

// 댓글 / 답글 작성
router.route('/comment/:idx')
   .post(async (req, res) => {
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).send('잘못된 글 번호입니다.');

      const rawContent = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      const returnQuery = sanitizeReturnQuery(req.body?.return_query);
      if (!rawContent) {
         return res.redirect(`/board/view/${idx}${returnQuery}#comments`);
      }

      let parentIdx = req.body?.parent_idx ? Number(req.body.parent_idx) : null;
      if (parentIdx !== null && (Number.isNaN(parentIdx) || parentIdx <= 0)) {
         parentIdx = null;
      }

      const userid = req.session.userid;
      const regIp = getClientIp(req);
      let dbConn = require('../db/dbConnect');

      try {
         // 게시글 존재 여부 확인
         let [postRows] = await dbConn.query('SELECT idx FROM board WHERE idx = ?', [idx]);
         if (postRows.length === 0) return res.status(404).send('글이 존재하지 않습니다.');

         // 답글인 경우 부모 댓글이 같은 게시글 소속인지 검증
         if (parentIdx !== null) {
            let [parentRows] = await dbConn.query(
               'SELECT idx FROM board_comment WHERE idx = ? AND board_idx = ?',
               [parentIdx, idx]
            );
            if (parentRows.length === 0) parentIdx = null;
         }

         const finalContent = await resolveGifContent(rawContent);
         await dbConn.query(
            'INSERT INTO board_comment (board_idx, parent_idx, userid, content, reg_date, reg_ip) VALUES (?, ?, ?, ?, now(), ?)',
            [idx, parentIdx, userid, finalContent, regIp]
         );

         req.session.skipHitIdx = idx;
         return res.redirect(`/board/view/${idx}${returnQuery}#comments`);
      } catch (err) {
         console.error(`${idx} 번호글 댓글 작성 오류:`, err);
         return res.status(500).send('댓글 작성 중 오류가 발생했습니다.');
      }
   });

// 댓글 삭제 (작성자 본인만 가능, 하위 답글 포함 정리)
router.route('/comment/del/:commentIdx')
   .post(async (req, res) => {
      let commentIdx = Number(req.params.commentIdx);
      if (Number.isNaN(commentIdx)) return res.status(400).send('잘못된 댓글 번호입니다.');

      const returnQuery = sanitizeReturnQuery(req.body?.return_query);
      let dbConn = require('../db/dbConnect');

      try {
         let [rows] = await dbConn.query(
            'SELECT idx, board_idx, userid FROM board_comment WHERE idx = ?',
            [commentIdx]
         );
         if (rows.length === 0) return res.status(404).send('댓글이 존재하지 않습니다.');

         if (rows[0].userid !== req.session.userid) {
            return res.status(403).send('댓글 작성자만 삭제할 수 있습니다.');
         }

         const boardIdx = rows[0].board_idx;

         // 해당 댓글과 그 하위 답글 ID 수집 후 일괄 삭제
         let [allRows] = await dbConn.query(
            'SELECT idx, parent_idx FROM board_comment WHERE board_idx = ?',
            [boardIdx]
         );
         const toDelete = new Set([commentIdx]);
         let added = true;
         while (added) {
            added = false;
            for (const r of allRows) {
               if (r.parent_idx && toDelete.has(r.parent_idx) && !toDelete.has(r.idx)) {
                  toDelete.add(r.idx);
                  added = true;
               }
            }
         }

         const ids = [...toDelete];
         const placeholders = ids.map(() => '?').join(', ');
         await dbConn.query(`DELETE FROM board_comment WHERE idx IN (${placeholders})`, ids);

         req.session.skipHitIdx = boardIdx;
         return res.redirect(`/board/view/${boardIdx}${returnQuery}#comments`);
      } catch (err) {
         console.error(`${commentIdx} 댓글 삭제 오류:`, err);
         return res.status(500).send('댓글 삭제 중 오류가 발생했습니다.');
      }
   });

// 추천 / 비추천 토글 (한 유저당 추천 1회, 비추천 1회 각각 가능 및 취소 가능)
router.route('/vote/:idx')
   .post(async (req, res) => {
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).json({ error: '잘못된 글 번호입니다.' });

      const voteType = req.body?.type;
      if (voteType !== 'up' && voteType !== 'down') {
         return res.status(400).json({ error: '잘못된 요청입니다.' });
      }

      const userid = req.session.userid;
      let dbConn = require('../db/dbConnect');

      try {
         // 게시글 존재 여부 확인
         let [postRows] = await dbConn.query('SELECT idx FROM board WHERE idx = ?', [idx]);
         if (postRows.length === 0) {
            return res.status(404).json({ error: '글이 존재하지 않습니다.' });
         }

         // 이미 해당 타입으로 눌렀는지 확인 후 토글
         let [existing] = await dbConn.query(
            'SELECT vote_type FROM board_vote WHERE board_idx = ? AND userid = ? AND vote_type = ?',
            [idx, userid, voteType]
         );

         if (existing.length > 0) {
            await dbConn.query(
               'DELETE FROM board_vote WHERE board_idx = ? AND userid = ? AND vote_type = ?',
               [idx, userid, voteType]
            );
         } else {
            await dbConn.query(
               'INSERT INTO board_vote (board_idx, userid, vote_type, reg_date) VALUES (?, ?, ?, now())',
               [idx, userid, voteType]
            );
         }

         // 최신 집계 및 내 투표 상태 반환
         let [countRows] = await dbConn.query(
            `SELECT
                SUM(CASE WHEN vote_type = 'up' THEN 1 ELSE 0 END) AS up_count,
                SUM(CASE WHEN vote_type = 'down' THEN 1 ELSE 0 END) AS down_count
             FROM board_vote WHERE board_idx = ?`,
            [idx]
         );
         let [myVotes] = await dbConn.query(
            'SELECT vote_type FROM board_vote WHERE board_idx = ? AND userid = ?',
            [idx, userid]
         );

         const upCount = Number(countRows[0].up_count || 0);
         const downCount = Number(countRows[0].down_count || 0);
         const voteScore = upCount - downCount;

         return res.json({
            upCount: upCount,
            downCount: downCount,
            voteScore: voteScore,
            isPopular: voteScore >= POPULAR_THRESHOLD,
            votedUp: myVotes.some((v) => v.vote_type === 'up'),
            votedDown: myVotes.some((v) => v.vote_type === 'down')
         });
      } catch (err) {
         console.error(`${idx} 번호글 추천 처리 오류:`, err);
         return res.status(500).json({ error: '추천 처리 중 오류가 발생했습니다.' });
      }
   });

// 글 수정
router.route('/edit/:idx')
   .get(async (req, res) => {
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).send('잘못된 글 번호입니다.');

      let page = Number(req.query.page) || 0;
      if (page < 0) page = 0;

      // db 연결
      let dbConn = require('../db/dbConnect');

      try {
         // 해당 글 불러오기
         let sql = `SELECT b.*, u.name AS author_name
                    FROM board b
                    LEFT JOIN user u ON b.userid = u.userid
                    WHERE b.idx = ?`;
         let [rows] = await dbConn.query(sql, [idx]);
         if (rows.length == 0) return res.status(404).send('글이 존재하지 않습니다.');

         if (!req.session.userid || rows[0].userid !== req.session.userid) {
            return res.status(403).render('edit_res', { error: true, msg: '작성자만 수정할 수 있습니다.' });
         }

         rows[0].authorName = rows[0].author_name || rows[0].userid;
         const initialContentJson = JSON.stringify(rows[0].content || '').replace(/</g, '\\u003c');
         return res.render('edit', { row: rows[0], page: page, initialContentJson: initialContentJson });
      } catch (err) {
         console.error(`${idx} 번호글 조회 오류:`, err);
         return res.status(400).send('글 조회 오류');
      }
   })
   .post(async (req, res) => {
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).send('잘못된 글 번호입니다.');

      // post data 가져오기
      let { title, content } = req.body || {};
      let page = Number(req.body?.page ?? req.query.page) || 0;
      if (page < 0) page = 0;

      if (!title || !content) {
         return res.status(400).send('필수값이 입력되지 않았습니다.');
      }

      const checked = validateBoardContent(content);
      if (!checked.ok) {
         return res.status(400).render('edit_res', { error: true, msg: checked.msg });
      }

      // db 연결
      let dbConn = require('../db/dbConnect');

      try {
         // 작성자 확인
         let [rows] = await dbConn.query('SELECT userid FROM board WHERE idx = ?', [idx]);
         if (rows.length == 0) return res.status(404).send('글이 존재하지 않습니다.');

         if (!req.session.userid || rows[0].userid !== req.session.userid) {
            return res.status(403).render('edit_res', { error: true, msg: '작성자만 수정할 수 있습니다.' });
         }

         // 글 수정 쿼리
         let sql = 'UPDATE board SET title = ?, content = ? WHERE idx = ? AND userid = ?';
         await dbConn.query(sql, [title, checked.content, idx, req.session.userid]);
         return res.redirect(page > 0 ? `/board/list/${page}` : '/board/list');
      } catch (err) {
         console.error('update 쿼리 오류:', err);
         return res.status(500).render('edit_res', { error: true, msg: '글 수정 오류입니다.' });
      }
   });

// 글 삭제
router.route('/del/:idx')
   .get(async (req, res) => {
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).send('잘못된 글 번호입니다.');

      let page = Number(req.query.page) || 0;
      if (page < 0) page = 0;

      let dbConn = require('../db/dbConnect');

      try {
         let [rows] = await dbConn.query('SELECT idx, userid, title FROM board WHERE idx = ?', [idx]);
         if (rows.length == 0) return res.status(404).send('글이 존재하지 않습니다.');

         if (!req.session.userid || rows[0].userid !== req.session.userid) {
            return res.status(403).render('del_res', { error: true, msg: '작성자만 삭제할 수 있습니다.' });
         }

         return res.render('del', { idx: idx, row: rows[0], page: page });
      } catch (err) {
         console.error(`${idx} 번호글 삭제 조회 오류:`, err);
         return res.status(400).send('글 조회 오류');
      }
   })
   .post(async (req, res) => {
      let idx = Number(req.params.idx);
      if (Number.isNaN(idx)) return res.status(400).send('잘못된 글 번호입니다.');

      let page = Number(req.body?.page ?? req.query.page) || 0;
      if (page < 0) page = 0;

      let dbConn = require('../db/dbConnect');
      try {
         // 작성자 확인
         let [rows] = await dbConn.query('SELECT userid FROM board WHERE idx = ?', [idx]);
         if (rows.length == 0) return res.status(404).send('글이 존재하지 않습니다.');

         if (!req.session.userid || rows[0].userid !== req.session.userid) {
            return res.status(403).render('del_res', { error: true, msg: '작성자만 삭제할 수 있습니다.' });
         }

         // 연관 추천·댓글 기록 및 글 삭제
         await dbConn.query('DELETE FROM board_vote WHERE board_idx = ?', [idx]);
         await dbConn.query('DELETE FROM board_comment WHERE board_idx = ?', [idx]);

         let sql = 'DELETE FROM board WHERE idx = ? AND userid = ?';
         await dbConn.query(sql, [idx, req.session.userid]);

         return res.redirect(page > 0 ? `/board/list/${page}` : '/board/list');
      } catch (err) {
         console.error('delete 쿼리 오류:', err);
         return res.status(500).render('del_res', { error: true, msg: '글 삭제 오류입니다.' });
      }
   });

// 모듈 내보내기
module.exports = router;