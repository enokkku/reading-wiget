export default async function handler(req, res) {
  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const DATABASE_ID = process.env.DATABASE_ID;

  if (!NOTION_TOKEN || !DATABASE_ID) {
    return res.status(500).json({ error: "환경변수(NOTION_TOKEN, DATABASE_ID)를 설정해 주세요." });
  }

  try {
    let results = [];
    let hasMore = true;
    let startCursor = undefined;

    while (hasMore) {
      const response = await fetch(`https://api.notion.com/v1/databases/${DATABASE_ID}/query`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${NOTION_TOKEN}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          page_size: 100,
          ...(startCursor ? { start_cursor: startCursor } : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        return res.status(response.status).json({ error: data.message });
      }

      results = results.concat(data.results);
      hasMore = data.has_more;
      startCursor = data.next_cursor;
    }

    const books = results
      .map((page) => {
        const props = page.properties;

        // 1. 제목 (title 타입 속성 자동 탐색)
        const titleProp = Object.values(props).find((p) => p.type === "title");
        const title = titleProp?.title?.map((t) => t.plain_text).join("") || "제목 없음";

        // 2. 독서 기간 ('독서 기간' 우선 탐색, 없으면 첫 번째 date 속성)
        const dateProp = props["독서 기간"] || Object.values(props).find((p) => p.type === "date");
        const start = dateProp?.date?.start?.slice(0, 10) || null;
        const end = dateProp?.date?.end?.slice(0, 10) || start;

        // 3. 책 표지 ('표지' 우선 탐색, 없으면 첫 번째 files 속성 또는 페이지 커버)
        const fileProp = props["표지"] || Object.values(props).find((p) => p.type === "files");
        let cover = "";
        if (fileProp?.files?.length > 0) {
          const f = fileProp.files[0];
          cover = f.type === "external" ? f.external.url : f.file.url;
        } else if (page.cover) {
          cover = page.cover.type === "external" ? page.cover.external.url : page.cover.file.url;
        }

        // 4. 저자 (선택 사항)
        const authorProp = props["저자"];
        const author = authorProp?.rich_text?.map((t) => t.plain_text).join("") || "";

        return { id: page.id, title, author, start, end, cover };
      })
      .filter((book) => book.start); // 날짜가 입력된 책만 표시

    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate");
    return res.status(200).json({ books });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
