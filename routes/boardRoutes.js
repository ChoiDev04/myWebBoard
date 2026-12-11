// express mmodule 불러오기
const express = require('express');
// 라우터 생성
const router = express.Router();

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

// 작성자 표시용 이름 및 중복 시 IP 세팅
function attachAuthorInfo(row) {
   row.authorName = row.author_name || row.userid;
   const shortIp = formatShortIp(row.reg_ip);
   row.authorIp = Number(row.name_cnt) > 1 && shortIp ? shortIp : '';
   return row;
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

      // mysql 연결 불러오기
      let dbConn = require('../db/dbConnect');

      // 글 등록
      try {
         let sql = 'INSERT INTO board VALUES(NULL, ?, ?, ?, 0, now(), ?)';
         let [results] = await dbConn.query(sql, [userid, title, content, regIp]);
         console.log('글쓰기 성공', results.insertId);
         return res.redirect('/board/list');
      } catch (err) {
         console.error('쿼리 실행 오류:', err);
         return res.status(500).render('write_res', { error: true, msg: '글등록 오류입니다.' });
      }
   });

// 리스트 페이지
router.route('/list{/*page}') // 선택적 파라메터로 page값 받기
   .get(async (req, res) => {
      let rawPage = Array.isArray(req.params.page) ? req.params.page[0] : req.params.page;
      let page = Number(rawPage) || 0; // page가 없으면 0

      // 검색 조건 (제목+내용 / 제목 / 내용)
      const allowedTypes = ['all', 'title', 'content'];
      const type = allowedTypes.includes(req.query.type) ? req.query.type : 'all';
      const keyword = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      let whereSql = '';
      let whereParams = [];
      if (keyword) {
         const likeKeyword = `%${keyword}%`;
         if (type === 'title') {
            whereSql = ' WHERE b.title LIKE ?';
            whereParams = [likeKeyword];
         } else if (type === 'content') {
            whereSql = ' WHERE b.content LIKE ?';
            whereParams = [likeKeyword];
         } else {
            whereSql = ' WHERE b.title LIKE ? OR b.content LIKE ?';
            whereParams = [likeKeyword, likeKeyword];
         }
      }

      // db 연결
      let dbConn = require('../db/dbConnect');
      // 전체 글의 수 확인
      let totalCount = 0; // 전체 글 수
      let pageCount = 5; // 페이지당 글 수
      let totalPage = 0; // 전체 페이지 수
      let offset = 0; // 페이지의 첫 글의 위치
      try {
         let sql = `SELECT COUNT(*) AS cnt FROM board b${whereSql}`; // 전체(또는 검색된) 레코드 수 조회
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

      // 해당 페이지 글 목록 불러오기 (작성자 이름 + 동명이인 수 조회)
      try {
         let sql = `SELECT b.idx, b.userid, b.title, b.reg_date, b.hit, b.reg_ip,
                           u.name AS author_name,
                           (SELECT COUNT(*) FROM user u2 WHERE u2.name = u.name) AS name_cnt
                    FROM board b
                    LEFT JOIN user u ON b.userid = u.userid${whereSql}
                    ORDER BY b.idx DESC LIMIT ?, ?`;
         let [rows] = await dbConn.query(sql, [...whereParams, offset, pageCount]);
         rows = rows.map(attachAuthorInfo);
         return res.render('list', {
            rows: rows,
            page: page,
            totalPage: totalPage,
            totalCount: totalCount,
            type: type,
            q: keyword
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

      const allowedTypes = ['all', 'title', 'content'];
      const type = allowedTypes.includes(req.query.type) ? req.query.type : 'all';
      const keyword = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      let backUrl = page > 0 ? `/board/list/${page}` : '/board/list';
      if (keyword) {
         backUrl += `?type=${encodeURIComponent(type)}&q=${encodeURIComponent(keyword)}`;
      }

      // db 연결
      let dbConn = require('../db/dbConnect');

      function nl2br(str) {
         if (typeof str != 'string') return str;
         return str.replace(/\n/g, '<br>');
      }

      try {
         // 해당 글 불러오기 (작성자 이름 + 동명이인 수 조회)
         let sql = `SELECT b.*, u.name AS author_name,
                           (SELECT COUNT(*) FROM user u2 WHERE u2.name = u.name) AS name_cnt
                    FROM board b
                    LEFT JOIN user u ON b.userid = u.userid
                    WHERE b.idx = ?`;
         let [rows] = await dbConn.query(sql, [idx]);
         if (rows.length == 0) return res.status(404).send('글이 존재하지 않습니다.');

         const isAuthor = req.session.userid === rows[0].userid;

         // 작성자가 아닌 경우에만 조회수 증가
         if (!isAuthor) {
            await dbConn.query('UPDATE board SET hit = hit + 1 WHERE idx = ?', [idx]);
            rows[0].hit = Number(rows[0].hit || 0) + 1;
         }

         //개행처리
         rows[0].content = nl2br(rows[0].content);
         attachAuthorInfo(rows[0]);

         return res.render('view', { row: rows[0], page: page, isAuthor: isAuthor, backUrl: backUrl });
      } catch (err) {
         console.error(`${idx} 번호글 조회 오류:`, err);
         return res.status(400).send('글 조회 오류');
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
         return res.render('edit', { row: rows[0], page: page });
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
         await dbConn.query(sql, [title, content, idx, req.session.userid]);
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

         // 글 삭제 쿼리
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