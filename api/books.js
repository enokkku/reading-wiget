export default async function handler(req, res) {
  // 1. 표지 이미지 색상 추출용 프록시 (보안 및 호환성 강화)
  const proxyCover = req.query?.proxyCover;
  if (proxyCover) {
    try {
      const targetUrl = Array.isArray(proxyCover) ? proxyCover[0] : proxyCover;
      const parsed = new URL(targetUrl);

      // http, https 프로토콜만 허용 (보안 점검)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return res.status(400).json({ error: '허용되지 않는 URL 형식입니다.' });
      }

      const imgRes = await fetch(parsed.toString(), {
        headers: {
          // 서점 사이트 등의 외부 이미지 링크 차단 방지
          'User-Agent': 'Mozilla/5.0 (compatible; ReadingWidget/1.0)',
          'Accept': 'image/*,*/*;q=0.8',
        },
      });

      if (!imgRes.ok) {
        return res.status(imgRes.status).end();
      }

      const contentType = imgRes.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) {
        return res.status(400).json({ error: '이미지 파일이 아닙니다.' });
      }

      const arrayBuffer = await imgRes.arrayBuffer();
      // Vercel 서버리스 응답 한도(4.5MB) 초과 시 안전하게 종료 (기본 갈색 라인으로 대체됨)
      if (arrayBuffer.byteLength > 4 * 1024 * 1024) {
        return res.status(413).end();
      }

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.status(200).send(Buffer.from(arrayBuffer));
    } catch (e) {
      return res.status(500).end();
    }
  }

  // 2. 노션 데이터베이스 조회
  const token = process.env.NOTION_TOKEN;
  const databaseId = process.env.DATABASE_ID;

  if (!token || !databaseId) {
    return res.status(500).json({ error: '환경변수(NOTION_TOKEN, DATABASE_ID)를 설정해 주세요.' });
  }

  try {
    let results = [];
    let hasMore = true;
    let startCursor = undefined;

    while (hasMore) {
      const response = await fetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Notion-Version': '2022-06-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          page_size: 100,
          ...(startCursor ? { start_cursor: startCursor } : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        return res.status(response.status).json({ error: data.message || '노션 데이터를 불러오지 못했습니다.' });
      }

      results = results.concat(data.results || []);
      hasMore = data.has_more;
      startCursor = data.next_cursor;
    }

    const sampleProps = results[0]
      ? Object.entries(results[0].properties).map(([k, v]) => `${k}(${v.type})`)
      : [];

    const books = results
      .map((page) => {
        const props = page.properties || {};

        // 제목 추출
        const titleProp = Object.values(props).find((p) => p.type === 'title');
        const title = titleProp?.title?.map((t) => t.plain_text).join('') || '제목 없음';

        // '독서 기록' 날짜 속성 우선 추출 (공백 무시)
        const entries = Object.entries(props);
        let dateEntry = entries.find(
          ([key, val]) => key.replace(/\s+/g, '').includes('독서기록') && val.type === 'date'
        );
        if (!dateEntry) {
          dateEntry = entries.find(([, val]) => val.type === 'date' && val.date?.start);
        }

        const dateObj = dateEntry ? dateEntry[1].date : null;
        const start = dateObj?.start ? dateObj.start.slice(0, 10) : null;
        const end = dateObj?.end ? dateObj.end.slice(0, 10) : start;

        // 표지 이미지 추출 (파일과 미디어 속성 우선 -> 없으면 페이지 커버)
        let cover = '';
        const fileProp = Object.values(props).find((p) => p.type === 'files' && p.files?.length > 0);
        if (fileProp) {
          const firstFile = fileProp.files[0];
          cover = firstFile.file?.url || firstFile.external?.url || '';
        } else if (page.cover) {
          cover = page.cover.file?.url || page.cover.external?.url || '';
        }

        return {
          id: page.id,
          title,
          start,
          end,
          cover,
          url: page.url,
        };
      })
      .filter((book) => book.start);

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      books,
      debug: {
        totalPages: results.length,
        matchedBooks: books.length,
        sampleProps,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
