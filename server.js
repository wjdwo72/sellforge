require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const axios = require('axios');

const app = express();
app.use(cors());
app.use(express.json());

const {
  NAVER_AD_API_KEY,
  NAVER_AD_SECRET_KEY,
  NAVER_AD_CUSTOMER_ID,
  NAVER_CLIENT_ID,
  NAVER_CLIENT_SECRET,
  GROQ_API_KEY,
  GROQ_MODEL = 'llama-3.3-70b-versatile',
  PORT = 3787
} = process.env;

// 네이버 검색광고 API 서명 생성 (HMAC-SHA256, base64)
function generateSignature(timestamp, method, uri, secretKey) {
  const message = `${timestamp}.${method}.${uri}`;
  return crypto.createHmac('sha256', secretKey).update(message).digest('base64');
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    adApiConfigured: Boolean(NAVER_AD_API_KEY && NAVER_AD_SECRET_KEY && NAVER_AD_CUSTOMER_ID),
    openApiConfigured: Boolean(NAVER_CLIENT_ID && NAVER_CLIENT_SECRET),
    aiCopyConfigured: Boolean(GROQ_API_KEY)
  });
});

/**
 * 실제 검색량/경쟁도: 네이버 검색광고 - 키워드도구 API
 * GET /api/keywords?seed=상품명
 */
app.get('/api/keywords', async (req, res) => {
  try {
    const { seed } = req.query;
    if (!seed) return res.status(400).json({ error: 'seed 파라미터(상품명/키워드)가 필요합니다.' });

    if (!NAVER_AD_API_KEY || !NAVER_AD_SECRET_KEY || !NAVER_AD_CUSTOMER_ID) {
      return res.status(500).json({
        error: '네이버 검색광고 API 키가 설정되지 않았습니다. server/.env 파일을 확인하세요.'
      });
    }

    const timestamp = Date.now().toString();
    const method = 'GET';
    const uri = '/keywordstool';
    const signature = generateSignature(timestamp, method, uri, NAVER_AD_SECRET_KEY);

    const hint = seed.replace(/\s+/g, '');

    const response = await axios.get(`https://api.naver.com${uri}`, {
      params: { hintKeywords: hint, showDetail: 1 },
      headers: {
        'X-Timestamp': timestamp,
        'X-API-KEY': NAVER_AD_API_KEY,
        'X-Customer': NAVER_AD_CUSTOMER_ID,
        'X-Signature': signature
      },
      timeout: 10000
    });

    const raw = response.data.keywordList || [];

    const toNum = (v) => {
      if (v === '< 10') return 5;
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };

    const keywords = raw.map((item) => {
      const pc = toNum(item.monthlyPcQcCnt);
      const mobile = toNum(item.monthlyMobileQcCnt);
      const total = pc + mobile;
      return {
        keyword: item.relKeyword,
        pcVolume: pc,
        mobileVolume: mobile,
        totalVolume: total,
        mobileRatio: total ? Math.round((mobile / total) * 100) : 0,
        competitionIdx: item.compIdx, // 낮음 / 중간 / 높음
        avgPcCpc: item.avgPcCpc ?? null,
        avgMobileCpc: item.avgMobileCpc ?? null,
        plAvgDepth: item.plAvgDepth ?? null
      };
    }).filter(k => k.totalVolume >= 0);

    res.json({ source: 'naver-searchad-keywordstool', seed, keywords });
  } catch (err) {
    const detail = err.response?.data || err.message;
    console.error('[keywordstool error]', detail);
    res.status(502).json({ error: '네이버 검색광고 API 호출에 실패했습니다.', detail });
  }
});

/**
 * 참고용: 네이버 쇼핑 검색 (연관 상품명, 전체 등록 상품 수 = 경쟁 강도 참고)
 * GET /api/shopping?query=상품명
 */
app.get('/api/shopping', async (req, res) => {
  try {
    const { query } = req.query;
    if (!query) return res.status(400).json({ error: 'query 파라미터가 필요합니다.' });
    if (!NAVER_CLIENT_ID || !NAVER_CLIENT_SECRET) {
      return res.status(500).json({ error: '네이버 오픈API 클라이언트 키가 설정되지 않았습니다.' });
    }

    const response = await axios.get('https://openapi.naver.com/v1/search/shop.json', {
      params: { query, display: 20, sort: 'sim' },
      headers: {
        'X-Naver-Client-Id': NAVER_CLIENT_ID,
        'X-Naver-Client-Secret': NAVER_CLIENT_SECRET
      },
      timeout: 10000
    });

    res.json({
      total: response.data.total,
      items: response.data.items.map((i) => ({
        title: i.title.replace(/<\/?b>/g, ''),
        lprice: i.lprice,
        mallName: i.mallName,
        category: [i.category1, i.category2, i.category3].filter(Boolean).join(' > ')
      }))
    });
  } catch (err) {
    const detail = err.response?.data || err.message;
    console.error('[shopping search error]', detail);
    res.status(502).json({ error: '네이버 쇼핑 검색 API 호출에 실패했습니다.', detail });
  }
});

/**
 * 참고용: 데이터랩 검색어 트렌드 (최근 12개월 상대 추이)
 * POST /api/datalab  body: { keyword }
 */
app.post('/api/datalab', async (req, res) => {
  try {
    const { keyword } = req.body || {};
    if (!keyword) return res.status(400).json({ error: 'keyword가 필요합니다.' });
    if (!NAVER_CLIENT_ID || !NAVER_CLIENT_SECRET) {
      return res.status(500).json({ error: '네이버 오픈API 클라이언트 키가 설정되지 않았습니다.' });
    }

    const today = new Date();
    const start = new Date(today);
    start.setMonth(start.getMonth() - 12);
    const fmt = (d) => d.toISOString().slice(0, 10);

    const response = await axios.post(
      'https://openapi.naver.com/v1/datalab/search',
      {
        startDate: fmt(start),
        endDate: fmt(today),
        timeUnit: 'month',
        keywordGroups: [{ groupName: keyword, keywords: [keyword] }]
      },
      {
        headers: {
          'X-Naver-Client-Id': NAVER_CLIENT_ID,
          'X-Naver-Client-Secret': NAVER_CLIENT_SECRET,
          'Content-Type': 'application/json'
        },
        timeout: 10000
      }
    );

    res.json(response.data);
  } catch (err) {
    const detail = err.response?.data || err.message;
    console.error('[datalab error]', detail);
    res.status(502).json({ error: '데이터랩 API 호출에 실패했습니다.', detail });
  }
});

/**
 * AI 상품 이미지 자동 생성 (무료, 키 불필요) — Pollinations.ai 프록시
 * GET /api/generate-image?prompt=설명&width=1024&height=618
 * 서버를 거쳐서 이미지를 내려주기 때문에 CORS 문제 없이 html2canvas로 캡처/다운로드까지 가능합니다.
 */
app.get('/api/generate-image', async (req, res) => {
  try {
    const { prompt, width = 1024, height = 618, seed } = req.query;
    if (!prompt) return res.status(400).json({ error: 'prompt 파라미터가 필요합니다.' });

    const finalSeed = seed !== undefined ? seed : Math.floor(Math.random() * 1000000);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true&seed=${finalSeed}`;

    const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 30000 });
    res.set('Content-Type', response.headers['content-type'] || 'image/jpeg');
    res.set('Access-Control-Allow-Origin', '*');
    res.send(response.data);
  } catch (err) {
    console.error('[image gen error]', err.message);
    res.status(502).json({ error: 'AI 이미지 생성에 실패했습니다. 잠시 후 다시 시도해주세요.' });
  }
});

/**
 * AI 카피 자동 생성 (제목/상세페이지/영상 프롬프트) — Groq API 사용 (무료)
 * 상품명에 실제로 맞는 문구를 생성합니다 (템플릿 조합이 아니라 진짜 AI가 작성).
 * POST /api/generate-copy  body: { product, description, keywords: string[] }
 */
app.post('/api/generate-copy', async (req, res) => {
  try {
    const { product, description, keywords, groqApiKeyOverride } = req.body || {};
    if (!product) return res.status(400).json({ error: 'product가 필요합니다.' });
    const activeGroqKey = groqApiKeyOverride || GROQ_API_KEY;
    if (!activeGroqKey) {
      return res.status(500).json({ error: 'GROQ_API_KEY가 설정되지 않았습니다. server/.env 파일을 확인하세요.' });
    }

    const kwLine = Array.isArray(keywords) && keywords.length ? keywords.slice(0, 8).join(', ') : '(없음)';

    const systemPrompt = `당신은 한국 이커머스(스마트스토어/쿠팡) 전문 카피라이터입니다.
주어진 실제 상품에 정확히 맞는 제목, 상세페이지 문구, 영상 프롬프트를 작성합니다.
절대 상품과 무관한 일반적인 속성(예: 식품이 아닌데 "방수", 실내용품인데 "캠핑용")을 갖다 붙이지 마세요.
상품명과 설명을 보고 실제로 그 상품에 해당하는 카테고리, 용도, 장점을 스스로 판단해서 작성하세요.
다른 설명 없이 아래 JSON 스키마 그대로만 출력하세요 (마크다운 코드블록, 그 외 텍스트 절대 금지):
{
  "titles": ["제목1", "제목2", "제목3", "제목4"],
  "heroTagline": "히어로 이미지 위에 들어갈 짧은 한 줄 카피",
  "intro": "제품 소개 2~3문장",
  "features": [
    {"title":"특징 제목", "desc":"1~2문장 설명"},
    {"title":"특징 제목", "desc":"1~2문장 설명"},
    {"title":"특징 제목", "desc":"1~2문장 설명"},
    {"title":"특징 제목", "desc":"1~2문장 설명"}
  ],
  "recommend": ["추천 대상1", "추천 대상2", "추천 대상3"],
  "faq": [
    {"q":"실제로 있을 법한 질문1", "a":"답변"},
    {"q":"실제로 있을 법한 질문2", "a":"답변"}
  ],
  "closing": "클로징 CTA 1~2문장",
  "videoClips": [
    {"scene":"클립1(오프닝 훅) 장면 묘사", "action":"동작 묘사", "mood":"톤/조명 묘사"},
    {"scene":"클립2(실사용) 장면 묘사", "action":"동작 묘사", "mood":"톤/조명 묘사"},
    {"scene":"클립3(클로징) 장면 묘사", "action":"동작 묘사", "mood":"톤/조명 묘사"}
  ]
}`;

    const userPrompt = `상품명: ${product}
추가 설명(선택): ${description || '(없음)'}
참고 키워드(자연스럽게 반영, 억지로 다 쓰지 않아도 됨): ${kwLine}`;

    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: GROQ_MODEL,
        temperature: 0.7,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      },
      {
        headers: {
          'Authorization': `Bearer ${activeGroqKey}`,
          'Content-Type': 'application/json'
        },
        timeout: 30000
      }
    );

    const raw = response.data.choices?.[0]?.message?.content || '';
    const cleaned = raw.replace(/```json|```/g, '').trim();
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      return res.status(502).json({ error: 'AI 응답을 JSON으로 해석하지 못했습니다.', raw });
    }

    res.json({ source: 'groq', copy: parsed });
  } catch (err) {
    const detail = err.response?.data || err.message;
    console.error('[generate-copy error]', detail);
    res.status(502).json({ error: 'AI 카피 생성에 실패했습니다.', detail });
  }
});

app.listen(PORT, () => {
  console.log(`✅ 네이버 키워드 프록시 서버 실행 중: http://localhost:${PORT}`);
  console.log(`   - 검색광고 API 설정됨: ${Boolean(NAVER_AD_API_KEY && NAVER_AD_SECRET_KEY && NAVER_AD_CUSTOMER_ID)}`);
  console.log(`   - 오픈API(쇼핑/데이터랩) 설정됨: ${Boolean(NAVER_CLIENT_ID && NAVER_CLIENT_SECRET)}`);
  console.log(`   - AI 카피 생성(Groq) 설정됨: ${Boolean(GROQ_API_KEY)}`);
});
