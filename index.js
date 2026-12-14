// 환경변수 불러오기
require('dotenv').config();
// express 모듈
const express = require('express');
// path 모듈
const path = require('path');
// crypto 모듈
const crypto = require('crypto');

// 서버 생성
const app = express();
// 프록시 환경(Render 등)에서 클라이언트 IP 정상 인식
app.set('trust proxy', 1);
// 포트 설정
const PORT = Number(process.env.PORT) || 3000;

// 뷰 엔진 설정
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// 정적 파일 서비스 설정 (이모티콘 이미지는 브라우저 캐시 활용)
app.use('/images/emoticons', express.static(path.join(__dirname, 'public', 'images', 'emoticons'), {
    maxAge: '7d'
}));
app.use(express.static(path.join(__dirname, 'public')));

// 바디파서
app.use(express.json()); // application/json 파싱
app.use(express.urlencoded({ extended: true })); // application/x-www-form-urlencoded 파싱

// 세션 설정
const session = require('express-session');
app.use(session({
    secret: crypto.randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: true,
    cookie: {
        maxAge: 1000 * 60 * 24
    }
}));

// 모든 뷰에서 로그인 사용자 정보 접근 가능하게 설정
app.use((req, res, next) => {
    res.locals.loginUser = req.session.userid ? {
        userid: req.session.userid,
        name: req.session.name || req.session.userid,
        profileEmoji: req.session.profileEmoji || ''
    } : null;
    next();
});

//라우터 미들웨어 등록
app.get('/', (req, res) => {
    if (req.session.userid) {
        return res.redirect('/board/list');
    }
    return res.redirect('/users/login');
});
app.use('/users', require('./routes/userRoutes'));
app.use('/board', require('./routes/boardRoutes'));

// 서버 실행
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port:${PORT}`);
});

