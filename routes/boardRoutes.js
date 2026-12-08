// express mmodule 불러오기
const express = require('express');
// 라우터 생성
const router = express.Router();
// 라우터 설정
router.route('/write')
.get((req,res) => {
    res.render('write');
})
.post(async(req,res) => {
     // post data 가져오기
     const {userid, title, content} = req.body;
     if ( !userid || !title || !content) {
        return res.status(400).send('필수값이 입력되지 않았습니다.');
     }

     // mysql 연결 불러오기
     let dbConn = require('../db/dbConnect');
     
     // 글 등록
     try {
        let sql = `INSERT INTO board VALUES(NULL, '${userid}', '${title}', '${content}', 0, now(), '')`;
        let [results] = await dbConn.query(sql);
        console.log('글쓰기 성공', res);
        return res.render('write_res', { error: false });
     } catch(err) {
        console.error('쿼리 실행 오류:', err);
        return res.status(400).send('쿼리 실행 오류');
     }
});

// 리스트 페이지
router.route('/list{/*page}') // 선택적 파라메터로 page값 받기
.get(async(req,res)=>{
   let page = req.params.page || 0; // page가 없으면 0
   // db 연결
   let dbConn = require('../db/dbConnect');
   // 전체 글의 수 확인
   let totalCount = 0; // 전체 글 수
   let pageCount = 5; // 페이지당 글 수
   let totalPage = 0; // 전체 페이지 수
   let offset = 0; // 페이지의 첫 글의 위치
   try {
      let sql = 'SELECT COUNT(*) FROM board'; // 전체 레코드 수 조회
      let [results] = await dbConn.query(sql);
      totalCount = results[0].cnt;
      totalPage = Math.ceil(totalCount/pageCount);
      if (page < 0) page = 0;
      if (page >= totalPage) page = totalPage - 1;
      offset = page * pageCount;
   } catch(err) {
      console.error('전체 글 개수 조회 오류:', err);
      return res.status(400).send('게시판 목록 조회 오류');
   }

   // 해당 페이지 글 목록 불러오기
   try {
      let sql = `SELECT * FROM board ORDER BY idx DESC LIMIT ${offset}, ${pageCount}`;
      let [rows] = await dbConn.query(sql);
      return res.render('list', {rows: rows, page: page, totalPage: totalPage});
   } catch(err) {
      console.error(`${page} 페이지 글목록 조회 오류:`, err);
      return res.status(400).send('게시판 목록 조회 오류');
   }

});



// 모듈 내보내기
module.exports = router;