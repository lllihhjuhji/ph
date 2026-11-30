const mangayomiSources = [{
    "name": "Pornhub",
    "lang": "ko",
    "baseUrl": "https://www.pornhub.com",
    "apiUrl": "",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=pornhub.com",
    "typeSource": "single",
    "itemType": 1,
    "isNsfw": true,
    "version": "1.0.6",
    "dateFormat": "",
    "dateFormatLocale": "",
    "pkgPath": "anime/pornhub.js"
}];

const PH_BASE = "https://www.pornhub.com";

class DefaultExtension extends MProvider {
    constructor() {
        super();
        this.client = new Client({ timeout: 30, connectTimeout: 10 });
    }

    getHeaders(url) {
        return {
            "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
            "Cookie": "accessAgeDisclaimerPH=1; accessAgeDisclaimerUK=1; accessPH=1; age_verified=1; platform=pc; hasVisited=1",
            "Referer": PH_BASE + "/",
            "Accept-Language": "en-US,en;q=0.9"
        };
    }

    async request(url) {
        const res = await this.client.get(url, this.getHeaders(url));
        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw new Error(`요청에 실패했습니다 (HTTP ${res.statusCode}).`);
        }
        return String(res.body || "");
    }

    // 큰 <script>/<style> 덩어리를 지워서 파싱을 가볍게 함
    clean(html) {
        return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
    }

    absUrl(href) {
        if (!href) return "";
        if (href.startsWith("http")) return href;
        if (href.startsWith("//")) return "https:" + href;
        if (href.startsWith("/")) return PH_BASE + href;
        return PH_BASE + "/" + href;
    }

    parseList(html) {
        const doc = new Document(this.clean(html));
        const items = doc.select("li.pcVideoListItem, li.videoblock");
        const list = [];
        const seen = {};

        for (const el of items) {
            const a = el.selectFirst("a[href*='view_video.php']");
            if (!a) continue;

            const link = this.absUrl(a.attr("href"));
            if (!link || seen[link]) continue;
            seen[link] = true;

            const img = el.selectFirst("img");
            let imageUrl = "";
            if (img) {
                imageUrl = img.attr("data-mediumthumb") || img.attr("data-src") || img.attr("data-thumb_url") || img.attr("src") || "";
            }

            let name = a.attr("title");
            if (!name) {
                const t = el.selectFirst("span.title a");
                name = t ? t.text.trim() : "제목 없음";
            }

            list.push({ name: name, imageUrl: this.absUrl(imageUrl), link: link });
        }

        const next = doc.selectFirst("li.page_next a, a.orangeButton[rel='next']");
        return { list: list, hasNextPage: !!next || list.length >= 20 };
    }

    async getPopular(page) {
        const html = await this.request(`${PH_BASE}/video?o=ht&page=${page}`);
        return this.parseList(html);
    }

    async getLatestUpdates(page) {
        const html = await this.request(`${PH_BASE}/video?o=cm&page=${page}`);
        return this.parseList(html);
    }

    async search(query, page, filters) {
        const q = encodeURIComponent(query);
        const html = await this.request(`${PH_BASE}/video/search?search=${q}&page=${page}`);
        return this.parseList(html);
    }

    async getDetail(url) {
        const html = await this.request(url);
        const doc = new Document(this.clean(html));

        const ogTitle = doc.selectFirst("meta[property='og:title']");
        const h1 = doc.selectFirst("h1.title span, h1 span.inlineFree");
        const name = h1 ? h1.text.trim() : (ogTitle ? ogTitle.attr("content") : "제목 없음");

        const ogImg = doc.selectFirst("meta[property='og:image']");
        const imageUrl = ogImg ? ogImg.attr("content") : "";

        const ogDesc = doc.selectFirst("meta[property='og:description']");
        const description = ogDesc ? ogDesc.attr("content") : "";

        const genre = [];
        for (const g of doc.select("div.categoriesWrapper a, div.tagsWrapper a")) {
            const t = g.text.trim();
            if (t && t !== "Suggest" && genre.indexOf(t) === -1) genre.push(t);
        }

        return {
            name: name,
            imageUrl: imageUrl,
            description: description,
            link: url,
            status: 1,
            genre: genre,
            episodes: [{
                name: "영상",
                url: url,
                dateUpload: Date.now().toString(),
                scanlator: ""
            }]
        };
    }

    // "mediaDefinitions": [ ... ] 배열을 괄호 짝 맞춰서 잘라냄
    extractJsonArray(text, key) {
        const k = text.indexOf(`"${key}"`);
        if (k === -1) return null;
        const start = text.indexOf("[", k);
        if (start === -1) return null;

        let depth = 0;
        let inStr = false;
        let esc = false;
        for (let i = start; i < text.length; i++) {
            const c = text[i];
            if (inStr) {
                if (esc) esc = false;
                else if (c === "\\") esc = true;
                else if (c === '"') inStr = false;
                continue;
            }
            if (c === '"') inStr = true;
            else if (c === "[") depth++;
            else if (c === "]") {
                depth--;
                if (depth === 0) {
                    try {
                        return JSON.parse(text.substring(start, i + 1));
                    } catch (e) {
                        return null;
                    }
                }
            }
        }
        return null;
    }

    async getVideoList(url) {
        // 1) 가벼운 embed 페이지 먼저, 2) 실패하면 원래 영상 페이지
        let defs = null;
        const keyMatch = /viewkey=([a-zA-Z0-9]+)/.exec(url);
        if (keyMatch) {
            try {
                const embedHtml = await this.request(`${PH_BASE}/embed/${keyMatch[1]}`);
                defs = this.extractJsonArray(embedHtml, "mediaDefinitions");
            } catch (e) {
                defs = null;
            }
        }
        if (!defs || defs.length === 0) {
            const html = await this.request(url);
            defs = this.extractJsonArray(html, "mediaDefinitions");
        }
        if (!defs) {
            throw new Error("영상 정보를 찾지 못했습니다. WebView에서 페이지를 확인해 주세요.");
        }

        const headers = {
            "User-Agent": this.getHeaders(url)["User-Agent"],
            "Referer": PH_BASE + "/"
        };

        // get_media 요청들을 동시에 처리
        const lists = await Promise.all(defs.map(async (d) => {
            if (!d || !d.videoUrl) return [];
            if (d.remote === true || d.videoUrl.indexOf("get_media") !== -1) {
                try {
                    const body = await this.request(this.absUrl(d.videoUrl));
                    const arr = JSON.parse(body);
                    return arr.filter(v => v && v.videoUrl);
                } catch (e) {
                    return [];
                }
            }
            return [d];
        }));
        const sources = [].concat(...lists);

        const videos = [];
        const seen = {};
        for (const s of sources) {
            // quality가 배열이면 마스터(자동 화질) 항목
            const isMaster = Array.isArray(s.quality);
            const q = isMaster ? 9999 : parseInt(s.quality);
            if (isNaN(q)) continue;

            const vurl = this.absUrl(s.videoUrl);
            if (seen[vurl]) continue;
            seen[vurl] = true;

            const isHls = s.format === "hls" || vurl.indexOf(".m3u8") !== -1;
            videos.push({
                url: vurl,
                originalUrl: vurl,
                quality: isMaster ? "자동 (HLS)" : `${q}p ${isHls ? "HLS" : "MP4"}`,
                headers: headers,
                _q: q,
                _hls: isHls ? 1 : 0
            });
        }

        if (videos.length === 0) {
            throw new Error("재생 가능한 주소를 받지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }

        // 자동 → 높은 화질 순, 같은 화질이면 MP4가 HLS보다 위
        videos.sort((a, b) => (b._q - a._q) || (a._hls - b._hls));
        return videos.map(v => ({
            url: v.url,
            originalUrl: v.originalUrl,
            quality: v.quality,
            headers: v.headers
        }));
    }

    getFilterList() {
        return [];
    }

    getSourcePreferences() {
        return [];
    }
}
