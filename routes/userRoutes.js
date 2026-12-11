// express mmodule 불러오기
const express = require('express');
// 라우터 생성
const router = express.Router();

// 단일 이모지 여부 검증 (빈 문자열은 기본 아이콘 복구용으로 허용)
function isValidSingleEmoji(str) {
    if (typeof str !== 'string') return false;
    const trimmed = str.trim();
    if (!trimmed) return true;
    if (trimmed.length > 32) return false;

    const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });
    const graphemes = [...segmenter.segment(trimmed)];
    if (graphemes.length !== 1) return false;

    const emojiRegex = /^(\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3)/u;
    return emojiRegex.test(trimmed);
}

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
        let sql = 'INSERT INTO user (userid, passwd, name, email, reg_date) VALUES(?, password(?), ?, ?, now())';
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
        req.session.profileEmoji = rows[0].profile_emoji || '';
        return res.redirect('/board/list');
     } catch(err) {
        console.error('select 쿼리 실행 오류 발생:', err);
        return res.status(400).send('쿼리 실행 오류');
     }    


});

router.route('/settings')
.get(async (req, res) => {
    if (!req.session.userid) {
        return res.redirect('/users/login');
    }

    let dbConn = require('../db/dbConnect');
    try {
        let [rows] = await dbConn.query(
            'SELECT userid, name, email, profile_emoji FROM user WHERE userid = ?',
            [req.session.userid]
        );
        if (rows.length === 0) {
            return res.redirect('/users/login');
        }
        req.session.profileEmoji = rows[0].profile_emoji || '';
        res.locals.loginUser.profileEmoji = req.session.profileEmoji;
        return res.render('settings', {
            user: rows[0],
            msg: req.query.saved ? '프로필 설정이 저장되었습니다.' : '',
            error: ''
        });
    } catch (err) {
        console.error('유저 설정 조회 오류:', err);
        return res.status(500).send('설정을 불러오는 중 오류가 발생했습니다.');
    }
})
.post(async (req, res) => {
    if (!req.session.userid) {
        return res.redirect('/users/login');
    }

    const rawEmoji = typeof req.body?.profile_emoji === 'string' ? req.body.profile_emoji.trim() : '';
    let dbConn = require('../db/dbConnect');

    if (!isValidSingleEmoji(rawEmoji)) {
        try {
            let [rows] = await dbConn.query(
                'SELECT userid, name, email, profile_emoji FROM user WHERE userid = ?',
                [req.session.userid]
            );
            return res.status(400).render('settings', {
                user: rows[0] || { userid: req.session.userid, name: req.session.name, email: '', profile_emoji: '' },
                msg: '',
                error: '프로필 사진은 이모지 1개만 입력할 수 있습니다. (초기화하려면 비워두세요)'
            });
        } catch (err) {
            return res.status(400).send('프로필 사진은 이모지 1개만 입력할 수 있습니다.');
        }
    }

    try {
        await dbConn.query(
            'UPDATE user SET profile_emoji = ? WHERE userid = ?',
            [rawEmoji, req.session.userid]
        );
        req.session.profileEmoji = rawEmoji;
        return res.redirect('/users/settings?saved=1');
    } catch (err) {
        console.error('프로필 이모지 저장 오류:', err);
        return res.status(500).send('설정 저장 중 오류가 발생했습니다.');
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