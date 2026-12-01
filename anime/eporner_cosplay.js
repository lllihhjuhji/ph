const mangayomiSources = [{
    "name": "Eporner · 코스프레",
    "lang": "ko",
    "baseUrl": "https://www.eporner.com",
    "apiUrl": "",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=eporner.com",
    "typeSource": "single",
    "itemType": 1,
    "isNsfw": true,
    "version": "1.0.0",
    "dateFormat": "",
    "dateFormatLocale": "",
    "pkgPath": "anime/eporner_cosplay.js"
}];

const EP_BASE = "https://www.eporner.com";
const EP_CAT = "/cat/cosplay";

class DefaultExtension extends MProvider {
    constructor() {
        super();
        this.client = new Client();
    }

    getHeaders() {
        return {
            "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
            "Referer": EP_BASE + "/",
            "Accept-Language": "en-US,en;q=0.9"
        };
    }

    async request(url, referer) {
        const h = this.getHeaders();
        if (referer) {
            h["Referer"] = referer;
            h["X-Requested-With"] = "XMLHttpRequest";
        }
        const res = await this.client.get(url, h);
        return res.body;
    }

    absUrl(href) {
        if (!href) return "";
        if (href.startsWith("http")) return href;
        if (href.startsWith("//")) return "https:" + href;
        if (href.startsWith("/")) return EP_BASE + href;
        return EP_BASE + "/" + href;
    }

    // 목록 주소: /cat/cosplay/ , /cat/cosplay/2/ , /cat/cosplay/2/SORT-top-weekly/
    listUrl(page, sort) {
        let u = EP_BASE + EP_CAT + "/";
        if (page > 1) u += page + "/";
        if (sort) u += "SORT-" + sort + "/";
        return u;
    }

    parseList(html) {
        const doc = new Document(html);
        const map = {};
        const order = [];

        for (const a of doc.select("a[href*='/video-']")) {
            const href = a.attr("href") || "";
            if (!/\/video-[A-Za-z0-9]+\//.test(href)) continue;
            const link = this.absUrl(href);
            if (!map[link]) {
                map[link] = { name: "", imageUrl: "" };
                order.push(link);
            }
            const item = map[link];

            const img = a.selectFirst("img");
            if (img) {
                const src = img.attr("data-src") || img.attr("data-original") || img.attr("src") || "";
                if (src && src.indexOf("data:") !== 0 && !item.imageUrl) {
                    item.imageUrl = this.absUrl(src);
                }
                const alt = img.attr("alt");
                if (alt && !item.name) item.name = alt.trim();
            } else {
                const t = (a.text || "").trim();
                if (t) item.name = t;
            }
        }

        const list = [];
        for (const link of order) {
            const it = map[link];
            if (!it.name) continue;
            list.push({ name: it.name, imageUrl: it.imageUrl, link: link });
        }

        const next = doc.selectFirst("a[title='Next page']");
        return { list: list, hasNextPage: !!next || list.length >= 30 };
    }

    async getPopular(page) {
        const html = await this.request(this.listUrl(page, "top-weekly"));
        return this.parseList(html);
    }

    async getLatestUpdates(page) {
        const html = await this.request(this.listUrl(page, ""));
        return this.parseList(html);
    }

    async search(query, page, filters) {
        const q = encodeURIComponent(String(query || "").trim() + " cosplay").replace(/%20/g, "+");
        let u = `${EP_BASE}/search/${q}/`;
        if (page > 1) u += page + "/";
        const html = await this.request(u);
        return this.parseList(html);
    }

    async getDetail(url) {
        const html = await this.request(url);
        const doc = new Document(html);

        const h1 = doc.selectFirst("h1");
        const ogTitle = doc.selectFirst("meta[property='og:title']");
        const name = h1 ? h1.text.trim() : (ogTitle ? ogTitle.attr("content") : "제목 없음");

        const ogImg = doc.selectFirst("meta[property='og:image']");
        const imageUrl = ogImg ? ogImg.attr("content") : "";

        const ogDesc = doc.selectFirst("meta[property='og:description']");
        const description = ogDesc ? ogDesc.attr("content") : "";

        const genre = [];
        for (const g of doc.select("#video-info-tags a")) {
            const t = g.text.trim();
            if (t && t.length < 30 && genre.indexOf(t) === -1) genre.push(t);
        }

        return {
            name: name,
            imageUrl: imageUrl,
            description: description,
            link: url,
            status: 1,
            genre: genre.slice(0, 20),
            episodes: [{
                name: "영상",
                url: url,
                dateUpload: Date.now().toString(),
                scanlator: ""
            }]
        };
    }

    async getVideoList(url) {
        const html = await this.request(url);
        const headers = {
            "User-Agent": this.getHeaders()["User-Agent"],
            "Referer": EP_BASE + "/"
        };
        const found = [];

        // 1) 페이지의 해시값으로 영상 정보(xhr) 요청
        const idMatch = /\/video-([A-Za-z0-9]+)\//.exec(url);
        const hashMatch = /hash\s*[:=]\s*["']([\da-f]{32})["']/.exec(html);
        if (idMatch && hashMatch) {
            try {
                const h = hashMatch[1];
                let enc = "";
                for (let i = 0; i < 32; i += 8) {
                    enc += parseInt(h.substr(i, 8), 16).toString(36);
                }
                const api = `${EP_BASE}/xhr/video/${idMatch[1]}?hash=${enc}&device=generic&domain=www.eporner.com&fallback=false`;
                const body = await this.request(api, url);
                const data = JSON.parse(body);
                const sources = data.sources || {};
                for (const kind of Object.keys(sources)) {
                    const group = sources[kind];
                    if (!group || typeof group !== "object") continue;
                    for (const label of Object.keys(group)) {
                        const f = group[label];
                        if (!f || !f.src || String(f.src).indexOf("http") !== 0) continue;
                        const isHls = kind === "hls" || String(f.src).indexOf(".m3u8") !== -1;
                        const m = /(\d+)\s*[pP]/.exec(label);
                        const q = m ? parseInt(m[1]) : 0;
                        found.push({
                            url: f.src,
                            quality: isHls ? (q ? `${q}p HLS` : "자동 HLS") : label,
                            _q: q,
                            _hls: isHls ? 1 : 0
                        });
                    }
                }
            } catch (e) {}
        }

        // 2) 안 되면 페이지의 다운로드 링크 사용
        if (found.length === 0) {
            const re = /href=["'](\/dload\/[^"']+)["']/g;
            let m;
            while ((m = re.exec(html)) !== null) {
                const qm = /(\d+)\s*[pP]/.exec(m[1]);
                const q = qm ? parseInt(qm[1]) : 0;
                found.push({
                    url: this.absUrl(m[1]),
                    quality: q ? `${q}p MP4` : "MP4",
                    _q: q,
                    _hls: 0
                });
            }
        }

        if (found.length === 0) {
            throw new Error("재생 주소를 찾지 못했습니다. WebView에서 페이지를 확인해 주세요.");
        }

        const seen = {};
        const videos = [];
        for (const f of found) {
            if (seen[f.url]) continue;
            seen[f.url] = true;
            videos.push(f);
        }

        // 높은 화질 먼저, 같은 화질이면 MP4가 HLS보다 위
        videos.sort((a, b) => (b._q - a._q) || (a._hls - b._hls));
        return videos.map(v => ({
            url: v.url,
            originalUrl: v.url,
            quality: v.quality,
            headers: headers
        }));
    }

    getFilterList() {
        return [];
    }

    getSourcePreferences() {
        return [];
    }
}
