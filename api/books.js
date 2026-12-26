export default async function handler(req, res) {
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

    // 디버깅용: 첫 번째 항목의 속성 이름과 타입 목록 추출
    const sampleProps = results[0]
      ? Object.entries(results[0].properties).map(([k, v]) => `${k}(${v.type})`)
      : [];

    const books = results
      .map((page) => {
        const props = page.properties || {};

        // 1. 제목 추출
        const titleProp = Object.values(props).find((p) => p.type === 'title');
        const title = titleProp?.title?.map((t) => t.plain_text).join('') || '제목 없음';

        // 2. 날짜 추출: 공백 제거 후 '독서기록' 우선 탐색 -> 없으면 값이 들어있는 아무 date 타입 속성 선택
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

        // 3. 표지 추출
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

    // 캐시 없이 즉시 반영되도록 설정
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
