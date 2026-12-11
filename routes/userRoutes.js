// express mmodule 불러오기
const express = require('express');
// 라우터 생성
const router = express.Router();
// 라우터 설정
router.route('/reg')
.get((req,res) => {
    res.render('register');
})
.post(async(req,res) => {
     // post data 가져오기
     const {userid, passwd, name, email} = req.body || {};
     if ( !userid || !passwd || !name || !email ) {
        return res.status(400).send('필수값이 입력되지 않았습니다.');
     }
     if ( passwd.length < 8 ) {
        return res.status(400).render('register_res', {error: true, msg: '비밀번호는 8자리 이상이어야 합니다.'});
     }

     // mysql 연결 불러오기
     let dbConn = require('../db/dbConnect');
     // 사용자 존재 여부 조회
     try {
        let sql = 'SELECT * FROM user WHERE userid = ?';
        let [rows] = await dbConn.query(sql, [userid]);
        
        if( rows.length > 0 ) {
            console.error('중복 아이디');
            return res.render('register_res', {error: true, msg: '이미 사용중인 아이디 입니다.'});
        }
     } catch(err) {
        console.error('select 쿼리 실행 오류 발생:', err);
        return res.status(400).send('쿼리 실행 오류');
     }

     // 사용자 추가
     try {
        let sql = 'INSERT INTO user VALUES(?, password(?), ?, ?, now())';
        let [results] = await dbConn.query(sql, [userid, passwd, name, email]);
        console.log('사용자 등록 성공:', userid);
        return res.render('register_res', {error: false, name: name});
     } catch(err) {
        console.error('쿼리 실행 오류:', err);
        return res.status(400).send('쿼리 실행 오류');
     }
});

router.route('/login')
.get((req,res) => {
    res.render('login');
})
.post(async(req,res)=>{
     // post data 가져오기
     const {userid, passwd} = req.body || {};
     if ( !userid || !passwd ) {
        return res.status(400).send('필수값이 입력되지 않았습니다.');
     }

     // mysql 연결 불러오기
     let dbConn = require('../db/dbConnect');
     // 사용자 존재 여부 조회
     try {
        let sql = 'SELECT * FROM user WHERE userid = ? AND passwd = password(?)';
        let [rows] = await dbConn.query(sql, [userid, passwd]);
        
        if( rows.length == 0 ) {
            console.error('로그인 실패');
            return res.render('login_res', {error: true, msg: '아이디 또는 비밀번호 가 일치하지 않습니다.'});
        }
        // 로그인 성공
        let name = rows[0].name;
        // 세션에 사용자 정보 저장
        req.session.userid = rows[0].userid;
        req.session.name = name;
        return res.redirect('/board/list');
     } catch(err) {
        console.error('select 쿼리 실행 오류 발생:', err);
        return res.status(400).send('쿼리 실행 오류');
     }    


});

router.route('/logout')
.get((req, res) => {
    req.session.destroy((err) => {
        if (err) console.error('로그아웃 오류:', err);
        res.clearCookie('connect.sid');
        return res.redirect('/users/login');
    });
})
.post((req, res) => {
    req.session.destroy((err) => {
        if (err) console.error('로그아웃 오류:', err);
        res.clearCookie('connect.sid');
        return res.redirect('/users/login');
    });
});

router.route('/info')
.get((req,res)=>{
    // 세션에서 로그인 사요자 정보 가져오기
    const userid = req.session.userid
    const name = req.session.name
    if ( !userid || !name ) {
        return res.status(401).send('로그인이 필요합니다.')
    }
    return res.status(200).send(`사용자 정보: ${userid} / ${name}`);
});

module.exports = router;