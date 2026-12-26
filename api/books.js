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

    const books = results
      .map((page) => {
        const props = page.properties || {};

        // 1. 제목 추출
        const titleProp = Object.values(props).find((p) => p.type === 'title');
        const title = titleProp?.title?.map((t) => t.plain_text).join('') || '제목 없음';

        // 2. '독서 기록' 날짜 속성만 추출
        const dateProp =
          props['독서 기록'] ||
          Object.entries(props).find(([key, val]) => key.includes('독서') && val.type === 'date')?.[1];

        const start = dateProp?.date?.start ? dateProp.date.start.slice(0, 10) : null;
        const end = dateProp?.date?.end ? dateProp.date.end.slice(0, 10) : start;

        // 3. 표지 이미지 추출 (파일과 미디어 속성 우선, 없으면 페이지 커버)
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

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ books });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
