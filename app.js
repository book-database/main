window.__APP_LOADED__ = true;

const SCOPES = 'https://www.googleapis.com/auth/drive.appdata';
const DATA_FILE_NAME = 'my_bookshelf_data.json';
const ITEMS_PER_PAGE = 50;
const MEDIA_ROOT_TAGS = ['#書籍', '#CD', '#VIDEO'];

let tokenClient = null;
let accessToken = null;
let driveFileId = null;
let allBooks = [];
let selectedIds = new Set();
let currentPagedIds = [];
let html5QrCode = null;
let isScanning = false;

let activeMediaTag = '#書籍';
let currentPage = 1;

// DOM要素
const appLogo = document.getElementById('app-logo');
const loginBtn = document.getElementById('login-btn');
const reloadBtn = document.getElementById('reload-btn');
const logoutBtn = document.getElementById('logout-btn');
const userInfo = document.getElementById('user-info');
const syncStatus = document.getElementById('sync-status');
const guestView = document.getElementById('guest-view');
const bootStatus = document.getElementById('boot-status');
const appView = document.getElementById('app-view');
const bookForm = document.getElementById('book-form');
const bookList = document.getElementById('book-list');
const searchInput = document.getElementById('search-input');
const filterStatus = document.getElementById('filter-status');
const filterOwnership = document.getElementById('filter-ownership');
const sortOrder = document.getElementById('sort-order');
const pagerTop = document.getElementById('pager-top');
const pagerBottom = document.getElementById('pager-bottom');
const mediaTabs = document.querySelectorAll('.media-tab');

// 一括削除DOM
const selectPageAll = document.getElementById('select-page-all');
const deleteSelectedBtn = document.getElementById('delete-selected-btn');
const cleanDuplicatesBtn = document.getElementById('clean-duplicates-btn');

const isbnInput = document.getElementById('isbn-input');
const fetchIsbnBtn = document.getElementById('fetch-isbn-btn');
const scanBarcodeBtn = document.getElementById('scan-barcode-btn');
const stopScanBtn = document.getElementById('stop-scan-btn');
const scannerWrapper = document.getElementById('scanner-wrapper');
const isbnMessage = document.getElementById('isbn-message');
const tagsInput = document.getElementById('tags');
const pubdateInput = document.getElementById('pubdate');
const titleInput = document.getElementById('title');

// 編集モーダル関連DOM
const editModal = document.getElementById('edit-modal');
const editForm = document.getElementById('edit-form');
const closeEditBtn = document.getElementById('close-edit-btn');
const cancelEditBtn = document.getElementById('cancel-edit-btn');
const saveEditBtn = document.getElementById('save-edit-btn');
const modalDeleteBtn = document.getElementById('modal-delete-btn');

function setBootMessage(msg, isError = false) {
  if (!bootStatus) return;
  bootStatus.textContent = msg;
  bootStatus.style.color = isError ? '#ef4444' : '#64748b';
  bootStatus.style.fontWeight = isError ? 'bold' : 'normal';
}

function waitForGoogleGsi(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      return resolve();
    }
    const start = Date.now();
    const timer = setInterval(() => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('Google認証ライブラリの読み込みがタイムアウトしました。'));
      }
    }, 100);
  });
}

async function initApp() {
  try {
    if (location.protocol === 'file:') {
      throw new Error('ローカルファイル(file://)からは動作しません。GitHub PagesのURL(https://...)から開いてください。');
    }

    setBootMessage('config.json を読み込んでいます...');
    const res = await fetch('./config.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) {
      throw new Error('config.json が見つかりません (HTTP ' + res.status + ')。');
    }

    const rawText = await res.text();
    let config;
    try {
      config = JSON.parse(rawText.replace(/^\uFEFF/, '').trim());
    } catch (e) {
      throw new Error('config.json のJSON書式エラーです。クォーテーションやカンマを確認してください。');
    }

    const clientId = (config.CLIENT_ID || '').trim();
    if (!clientId || clientId.startsWith('YOUR_')) {
      throw new Error('config.json の CLIENT_ID が未設定です。');
    }

    setBootMessage('Google認証サービスを準備しています...');
    await waitForGoogleGsi();

    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      callback: async (tokenResponse) => {
        if (tokenResponse.error) {
          alert('認証エラーが発生しました: ' + tokenResponse.error);
          return;
        }
        accessToken = tokenResponse.access_token;
        onLoginSuccess();
      }
    });

    loginBtn.textContent = 'Googleでログイン';
    loginBtn.disabled = false;
    setBootMessage('準備完了（右上のボタンからログインできます）');
  } catch (err) {
    console.error(err);
    loginBtn.textContent = '設定エラー';
    setBootMessage('⚠️ ' + err.message, true);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}

if (appLogo) {
  appLogo.onclick = () => {
    location.reload();
  };
}

reloadBtn.onclick = async () => {
  if (!accessToken) {
    location.reload();
    return;
  }
  reloadBtn.disabled = true;
  try {
    await loadBooksFromDrive();
  } finally {
    reloadBtn.disabled = false;
  }
};

loginBtn.onclick = () => {
  if (!tokenClient) return;
  tokenClient.requestAccessToken({ prompt: '' });
};

logoutBtn.onclick = async () => {
  await stopBarcodeScanner();
  closeEditModal();
  if (accessToken) {
    google.accounts.oauth2.revoke(accessToken);
  }
  accessToken = null;
  driveFileId = null;
  allBooks = [];
  selectedIds.clear();
  currentPage = 1;
  loginBtn.classList.remove('hidden');
  userInfo.classList.add('hidden');
  guestView.classList.remove('hidden');
  appView.classList.add('hidden');
  bookList.innerHTML = '';
  pagerTop.classList.add('hidden');
  pagerBottom.classList.add('hidden');
};

async function onLoginSuccess() {
  loginBtn.classList.add('hidden');
  userInfo.classList.remove('hidden');
  guestView.classList.add('hidden');
  appView.classList.remove('hidden');
  await loadBooksFromDrive();
}

function setSyncStatus(text, isBusy = false) {
  syncStatus.textContent = text;
  syncStatus.classList.toggle('syncing', isBusy);
}

// メディアタブ切り替え
function setActiveMediaTag(tag) {
  activeMediaTag = tag;
  currentPage = 1;
  mediaTabs.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tag === tag);
  });
  renderBooks();
}

mediaTabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    setActiveMediaTag(btn.dataset.tag);
  });
});

// ==========================
// タグ・メディア種別・ジャンル自動判定ヘルパー
// ==========================
function parseTags(rawText) {
  if (!rawText) return [];
  const parts = rawText
    .split(/[\s,、]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : '#' + t));
  return [...new Set(parts)];
}

// タイトルやメタ情報から DVD / Blu-ray 等の映像作品キーワードを検出
function detectVideoFormatTags(text) {
  if (!text) return [];
  const s = String(text);
  const found = [];
  if (/blu-?ray|ブルーレイ|bd-?rom|\bbd\b/i.test(s)) {
    found.push('#VIDEO', '#Blu-ray');
  }
  if (/\bdvd\b/i.test(s)) {
    found.push('#VIDEO', '#DVD');
  }
  if (/uhd|4k\s*ultra/i.test(s)) {
    found.push('#VIDEO', '#4K-UHD');
  }
  if (/vhs|レーザーディスク|映像|映画|劇場版|アニメdvd|アニメbd/i.test(s)) {
    found.push('#VIDEO');
  }
  return [...new Set(found)];
}

// コードと周辺テキストからルート種別タグ（#書籍 / #CD / #VIDEO）を決定
function detectMediaTag(code, hintText = '') {
  const videoHints = detectVideoFormatTags(hintText);
  if (videoHints.includes('#VIDEO')) {
    return '#VIDEO';
  }
  const clean = normalizeIsbn(code);
  if (clean.length === 13 && (clean.startsWith('49') || clean.startsWith('45'))) {
    return '#CD';
  }
  return '#書籍';
}

function getItemTags(item) {
  if (Array.isArray(item.tags) && item.tags.length > 0) {
    return item.tags;
  }
  return [detectMediaTag(item.isbn, item.title)];
}

// Cコード（日本図書コード4桁）から形態タグ・ジャンルタグに変換
function parseCCodeTags(cCodeRaw) {
  if (!cCodeRaw) return [];
  const digits = String(cCodeRaw).replace(/\D/g, '');
  if (digits.length < 4) return [];

  const tags = [];
  const formDigit = digits[1];
  const genreCode = digits.slice(2, 4);

  const formMap = {
    '0': '#単行本',
    '1': '#文庫',
    '2': '#新書',
    '3': '#全集・双書',
    '4': '#ムック・その他',
    '5': '#事典・辞典',
    '6': '#図鑑',
    '7': '#絵本',
    '9': '#コミック'
  };
  if (formMap[formDigit]) tags.push(formMap[formDigit]);

  const gNum = Number(genreCode);
  if (gNum >= 10 && gNum <= 16) tags.push('#哲学・心理・宗教');
  else if (gNum >= 20 && gNum <= 26) tags.push('#歴史・地理');
  else if (gNum === 30 || gNum === 31 || gNum === 32 || gNum === 36 || gNum === 39) tags.push('#社会・政治・法律');
  else if (gNum === 33 || gNum === 34) tags.push('#ビジネス・経済');
  else if (gNum === 37) tags.push('#教育');
  else if (gNum >= 40 && gNum <= 48) tags.push('#自然科学・理学');
  else if (gNum === 47) tags.push('#医学・健康');
  else if (gNum === 55) tags.push('#コンピュータ・IT');
  else if (gNum >= 50 && gNum <= 58) tags.push('#工学・技術');
  else if (gNum === 59 || gNum === 77) tags.push('#生活・暮らし');
  else if (gNum >= 60 && gNum <= 65) tags.push('#産業');
  else if (gNum === 71 || gNum === 72) tags.push('#芸術・アート');
  else if (gNum === 73) tags.push('#音楽');
  else if (gNum === 74) tags.push('#映画・演劇');
  else if (gNum === 75 || gNum === 78) tags.push('#趣味・スポーツ');
  else if (gNum === 76) tags.push('#ゲーム・サブカル');
  else if (gNum === 79) tags.push('#コミック');
  else if (gNum >= 80 && gNum <= 87) tags.push('#語学');
  else if (gNum === 91 || gNum === 92) tags.push('#詩歌・戯曲');
  else if (gNum === 93 || gNum === 97) tags.push('#小説・物語');
  else if (gNum === 95) tags.push('#エッセイ・評論');
  else if (gNum >= 90 && gNum <= 98) tags.push('#文学');

  return [...new Set(tags)];
}

// Google Books の英語カテゴリや NDL の分類/件名を日本語タグに変換
function translateCategoryToTags(rawCategories) {
  if (!Array.isArray(rawCategories)) return [];
  const tags = [];

  rawCategories.forEach((cat) => {
    const s = String(cat || '').trim();
    if (!s) return;
    const lower = s.toLowerCase();

    if (lower.includes('computer') || lower.includes('software') || lower.includes('programming') || lower.includes('情報')) {
      tags.push('#コンピュータ・IT');
    } else if (lower.includes('comic') || lower.includes('graphic novel') || lower.includes('manga') || lower.includes('漫画') || lower.includes('コミック')) {
      tags.push('#コミック');
    } else if (lower.includes('business') || lower.includes('economics') || lower.includes('finance') || lower.includes('経済') || lower.includes('経営')) {
      tags.push('#ビジネス・経済');
    } else if (lower.includes('fiction') || lower.includes('novel') || lower.includes('小説')) {
      tags.push('#小説・物語');
    } else if (lower.includes('literary') || lower.includes('literature') || lower.includes('poetry') || lower.includes('文学')) {
      tags.push('#文学');
    } else if (lower.includes('history') || lower.includes('歴史')) {
      tags.push('#歴史・地理');
    } else if (lower.includes('science') || lower.includes('mathematics') || lower.includes('physics') || lower.includes('科学') || lower.includes('数学')) {
      tags.push('#自然科学・理学');
    } else if (lower.includes('medical') || lower.includes('health') || lower.includes('医学') || lower.includes('健康')) {
      tags.push('#医学・健康');
    } else if (lower.includes('philosophy') || lower.includes('psychology') || lower.includes('religion') || lower.includes('哲学') || lower.includes('心理')) {
      tags.push('#哲学・心理・宗教');
    } else if (lower.includes('art') || lower.includes('design') || lower.includes('photography') || lower.includes('芸術') || lower.includes('デザイン')) {
      tags.push('#芸術・アート');
    } else if (lower.includes('music') || lower.includes('音楽')) {
      tags.push('#音楽');
    } else if (lower.includes('performing arts') || lower.includes('film') || lower.includes('movie') || lower.includes('映画') || lower.includes('映像')) {
      tags.push('#映画・映像');
    } else if (lower.includes('cooking') || lower.includes('house') || lower.includes('craft') || lower.includes('料理')) {
      tags.push('#生活・暮らし');
    } else if (lower.includes('language') || lower.includes('語学') || lower.includes('英語')) {
      tags.push('#語学');
    } else if (lower.includes('social') || lower.includes('political') || lower.includes('law') || lower.includes('社会') || lower.includes('政治')) {
      tags.push('#社会・政治・法律');
    } else if (/^[ぁ-んァ-ヶー一-龠0-9A-Za-z・]+$/.test(s) && s.length <= 12) {
      tags.push('#' + s);
    }
  });

  return [...new Set(tags)];
}

// NDC（日本十進分類法 000〜999）からジャンルタグに変換
function parseNdcTags(ndcRaw) {
  if (!ndcRaw) return [];
  const m = String(ndcRaw).match(/(\d{3})/);
  if (!m) return [];
  const code = Number(m[1]);
  if (code === 7) return ['#コンピュータ・IT'];
  const top = Math.floor(code / 100);
  const ndcMap = {
    0: '#総記・情報',
    1: '#哲学・心理・宗教',
    2: '#歴史・地理',
    3: '#社会・ビジネス',
    4: '#自然科学・理学',
    5: '#工学・技術',
    6: '#産業',
    7: '#芸術・エンタメ',
    8: '#語学',
    9: '#文学'
  };
  return ndcMap[top] ? [ndcMap[top]] : [];
}

// メディア種別タグ＋自動ジャンルタグをタグ入力欄へ反映（ユーザー手入力のタグも維持）
function applyAutoTags(code, extraTags = [], hintText = '') {
  const rootTag = detectMediaTag(code, hintText);
  const videoSubTags = detectVideoFormatTags(hintText).filter((t) => t !== '#VIDEO');
  const existingUserTags = parseTags(tagsInput.value).filter((t) => !MEDIA_ROOT_TAGS.includes(t));

  const combined = [rootTag, ...videoSubTags, ...extraTags, ...existingUserTags];
  tagsInput.value = [...new Set(combined)].join(' ');
}

// タイトル入力時に DVD / Blu-ray 等が含まれていたら #CD -> #VIDEO へ自動昇格
titleInput.addEventListener('blur', () => {
  const videoTags = detectVideoFormatTags(titleInput.value);
  if (videoTags.includes('#VIDEO')) {
    const current = parseTags(tagsInput.value).filter((t) => t !== '#CD');
    const merged = ['#VIDEO', ...videoTags.filter((t) => t !== '#VIDEO'), ...current.filter((t) => t !== '#VIDEO')];
    tagsInput.value = [...new Set(merged)].join(' ');
  }
});

// ==========================
// 重複チェックヘルパー
// ==========================
function findDuplicateByCode(cleanCode, excludeId = null) {
  if (!cleanCode) return null;
  return allBooks.find((b) => b.id !== excludeId && b.isbn && normalizeIsbn(b.isbn) === cleanCode) || null;
}

function findDuplicateByTitle(rawTitle, excludeId = null) {
  const norm = String(rawTitle || '').trim().toLowerCase();
  if (!norm) return null;
  return allBooks.find((b) => b.id !== excludeId && String(b.title || '').trim().toLowerCase() === norm) || null;
}

// 出版年月の表記整形
function formatPubdate(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (/^\d{8}$/.test(s)) {
    return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
  }
  if (/^\d{6}$/.test(s)) {
    return s.slice(0, 4) + '-' + s.slice(4, 6);
  }
  if (/^\d{4}\.\d{1,2}$/.test(s)) {
    const parts = s.split('.');
    return parts[0] + '-' + parts[1].padStart(2, '0');
  }
  return s;
}

function dateToComparableNumber(rawDate) {
  if (!rawDate) return null;
  const digits = String(rawDate).replace(/\D/g, '');
  if (!digits) return null;
  const padded = (digits + '00000000').slice(0, 8);
  return Number(padded);
}

// ==========================
// ISBN / JAN 検索・書誌/ジャンル自動補完
// ==========================
function setIsbnMessage(text, type = 'info') {
  isbnMessage.textContent = text;
  isbnMessage.className = 'isbn-message ' + type;
}

function normalizeIsbn(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

async function lookupBookByIsbn(rawCode) {
  const code = normalizeIsbn(rawCode);
  if (code.length !== 10 && code.length !== 13) {
    setIsbnMessage('ISBN / JANコードは10桁または13桁の数字で入力してください。', 'error');
    return;
  }

  isbnInput.value = code;

  // 既存登録の重複チェック（コード一致）
  const dup = findDuplicateByCode(code);

  applyAutoTags(code);
  setIsbnMessage('書誌・メディア・ジャンル情報を検索中...', 'info');
  fetchIsbnBtn.disabled = true;

  try {
    const results = await Promise.allSettled([
      fetchFromOpenBD(code),
      fetchFromGoogleBooks(code),
      fetchFromNDL(code)
    ]);

    const sources = results
      .map((r) => (r.status === 'fulfilled' ? r.value : null))
      .filter(Boolean);

    if (sources.length > 0) {
      const merged = {
        title: (sources.find((s) => s.title) || {}).title || '',
        author: (sources.find((s) => s.author) || {}).author || '',
        publisher: (sources.find((s) => s.publisher) || {}).publisher || '',
        pubdate: formatPubdate((sources.find((s) => s.pubdate) || {}).pubdate || ''),
        genreTags: [...new Set(sources.flatMap((s) => s.genreTags || []))],
        mediaHint: sources.map((s) => s.mediaHint || '').join(' ')
      };

      if (merged.title) titleInput.value = merged.title;
      if (merged.author) document.getElementById('author').value = merged.author;
      if (merged.publisher) document.getElementById('publisher').value = merged.publisher;
      if (merged.pubdate) pubdateInput.value = merged.pubdate;

      // タイトル＋メディアヒント＋ジャンルタグを統合してタグ欄を更新
      applyAutoTags(code, merged.genreTags, merged.title + ' ' + merged.mediaHint);

      if (dup) {
        setIsbnMessage('⚠️ 重複注意: このコードは既に登録済みです（「' + dup.title + '」）。情報をフォームに反映しました。', 'warning');
      } else {
        const missingNote = !merged.publisher ? '（※出版社データなし）' : '';
        setIsbnMessage('取得完了: 「' + merged.title + '」を反映しました ' + missingNote, 'success');
      }
    } else {
      if (dup) {
        setIsbnMessage('⚠️ このコードは既に「' + dup.title + '」として登録済みです（外部API該当なし）。', 'warning');
      } else {
        setIsbnMessage('該当情報が見つかりませんでした（種別タグは付与済。DVD/BDの場合はタイトル入力または #VIDEO を指定してください）。', 'error');
      }
    }
  } catch (err) {
    console.error(err);
    setIsbnMessage('情報の取得中に通信エラーが発生しました。', 'error');
  } finally {
    fetchIsbnBtn.disabled = false;
  }
}

async function fetchFromOpenBD(isbn) {
  const res = await fetch('https://api.openbd.jp/v1/get?isbn=' + isbn);
  const data = await res.json();
  if (!data || !data[0]) return null;

  const summary = data[0].summary || {};
  const onix = data[0].onix || {};

  let publisher = summary.publisher || '';
  if (!publisher && onix.PublishingDetail) {
    const pubList = onix.PublishingDetail.Publisher;
    if (Array.isArray(pubList) && pubList[0] && pubList[0].PublisherName) {
      publisher = pubList[0].PublisherName;
    }
    const impList = onix.PublishingDetail.Imprint;
    if (!publisher && Array.isArray(impList) && impList[0] && impList[0].ImprintName) {
      publisher = impList[0].ImprintName;
    }
  }

  let pubdate = summary.pubdate || '';
  if (!pubdate && onix.PublishingDetail && Array.isArray(onix.PublishingDetail.PublishingDate)) {
    const pd = onix.PublishingDetail.PublishingDate[0];
    if (pd && pd.Date) pubdate = pd.Date;
  }

  // ONIX Subject から Cコード（SubjectSchemeIdentifier: "78"）とキーワード（"20"）を抽出
  const genreTags = [];
  const subjects = (onix.DescriptiveDetail && onix.DescriptiveDetail.Subject) || [];
  if (Array.isArray(subjects)) {
    subjects.forEach((sub) => {
      if (sub.SubjectSchemeIdentifier === '78' && sub.SubjectCode) {
        genreTags.push(...parseCCodeTags(sub.SubjectCode));
      }
    });
  }

  const cleanAuthor = summary.author ? summary.author.replace(/,\s*/g, ' ').trim() : '';
  if (!summary.title && !cleanAuthor && !publisher) return null;

  return {
    title: summary.title || '',
    author: cleanAuthor,
    publisher: publisher,
    pubdate: formatPubdate(pubdate),
    genreTags: [...new Set(genreTags)],
    mediaHint: ''
  };
}

async function fetchFromGoogleBooks(isbn) {
  const res = await fetch('https://www.googleapis.com/books/v1/volumes?q=isbn:' + isbn);
  const data = await res.json();
  if (!data.items || data.items.length === 0) return null;

  const info = data.items[0].volumeInfo || {};
  const genreTags = translateCategoryToTags(info.categories || []);

  return {
    title: info.title || '',
    author: info.authors ? info.authors.join(', ') : '',
    publisher: info.publisher || '',
    pubdate: formatPubdate(info.publishedDate || ''),
    genreTags: genreTags,
    mediaHint: ''
  };
}

async function fetchFromNDL(code) {
  const isIsbn = code.startsWith('978') || code.startsWith('979') || code.length === 10;
  const param = isIsbn ? 'isbn=' + code : 'any=' + code;
  const res = await fetch('https://ndlsearch.ndl.go.jp/api/opensearch?' + param);
  if (!res.ok) return null;

  const xmlText = await res.text();
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
  const item = xmlDoc.querySelector('item');
  if (!item) return null;

  const titleEl = item.querySelector('title');
  const creatorEl = item.getElementsByTagNameNS('*', 'creator')[0];
  const publisherEl = item.getElementsByTagNameNS('*', 'publisher')[0];
  const issuedEl = item.getElementsByTagNameNS('*', 'issued')[0] || item.getElementsByTagNameNS('*', 'date')[0];
  const categoryEls = Array.from(item.querySelectorAll('category'));
  const subjectEls = Array.from(item.getElementsByTagNameNS('*', 'subject'));

  const title = titleEl && titleEl.textContent ? titleEl.textContent.trim() : '';
  const author = creatorEl && creatorEl.textContent ? creatorEl.textContent.trim() : '';
  const publisher = publisherEl && publisherEl.textContent ? publisherEl.textContent.trim() : '';
  const pubdate = issuedEl && issuedEl.textContent ? issuedEl.textContent.trim() : '';

  const categoryTexts = categoryEls.map((el) => el.textContent.trim()).filter(Boolean);
  const subjectTexts = subjectEls.map((el) => el.textContent.trim()).filter(Boolean);

  let genreTags = [];
  subjectTexts.forEach((st) => {
    genreTags.push(...parseNdcTags(st));
  });
  genreTags.push(...translateCategoryToTags(subjectTexts));

  // NDLのcategoryには「図書」「録音資料」「映像資料」「ビデオ」などが入る
  const mediaHint = categoryTexts.join(' ') + ' ' + subjectTexts.join(' ');
  if (categoryTexts.some((c) => /映像|ビデオ|録画/.test(c))) {
    genreTags.push('#映画・映像');
  }

  if (!title && !author && !publisher) return null;

  return {
    title: title,
    author: author.replace(/,\s*/g, ' '),
    publisher: publisher,
    pubdate: formatPubdate(pubdate),
    genreTags: [...new Set(genreTags)],
    mediaHint: mediaHint
  };
}

fetchIsbnBtn.onclick = () => lookupBookByIsbn(isbnInput.value);

isbnInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    lookupBookByIsbn(isbnInput.value);
  }
});

// バーコードスキャナー制御
scanBarcodeBtn.onclick = async () => {
  if (isScanning) return;
  scannerWrapper.classList.remove('hidden');
  setIsbnMessage('カメラを起動しています...', 'info');

  try {
    html5QrCode = new Html5Qrcode('barcode-reader', {
      experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      verbose: false
    });

    await html5QrCode.start(
      { facingMode: 'environment' },
      {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const width = Math.floor(viewfinderWidth * 0.85);
          const height = Math.floor(Math.min(viewfinderHeight * 0.45, 160));
          return { width: width, height: height };
        },
        videoConstraints: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 720 },
          focusMode: { ideal: 'continuous' }
        },
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8
        ]
      },
      async (decodedText) => {
        const clean = normalizeIsbn(decodedText);
        const isBookIsbn = clean.length === 13 && (clean.startsWith('978') || clean.startsWith('979'));
        const isMediaJan = clean.length === 13 && (clean.startsWith('49') || clean.startsWith('45'));

        if (isBookIsbn || isMediaJan) {
          await stopBarcodeScanner();
          await lookupBookByIsbn(clean);
        } else {
          setIsbnMessage('読み取り中（別コード検知: ' + clean + '）... 978(書籍) または 49/45(CD・DVD・BD) を映してください', 'info');
        }
      },
      () => {}
    );

    isScanning = true;
    setIsbnMessage('バーコードを少し離して（15〜20cm）枠内に映してください。', 'info');
  } catch (err) {
    console.error(err);
    scannerWrapper.classList.add('hidden');
    setIsbnMessage('カメラ起動エラー: ' + (err.message || err), 'error');
  }
};

stopScanBtn.onclick = () => stopBarcodeScanner();

async function stopBarcodeScanner() {
  if (html5QrCode && isScanning) {
    try {
      await html5QrCode.stop();
      html5QrCode.clear();
    } catch (e) {
      console.error(e);
    }
  }
  isScanning = false;
  scannerWrapper.classList.add('hidden');
}

// Google Drive 同期処理
async function loadBooksFromDrive() {
  setSyncStatus('読み込み中...', true);
  try {
    const query = encodeURIComponent("name = '" + DATA_FILE_NAME + "' and 'appDataFolder' in parents and trashed = false");
    const searchRes = await fetch('https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=' + query + '&fields=files(id,name)', {
      headers: { Authorization: 'Bearer ' + accessToken },
      cache: 'no-store'
    });
    const searchData = await searchRes.json();

    if (searchData.files && searchData.files.length > 0) {
      driveFileId = searchData.files[0].id;
      const fileRes = await fetch('https://www.googleapis.com/drive/v3/files/' + driveFileId + '?alt=media', {
        headers: { Authorization: 'Bearer ' + accessToken },
        cache: 'no-store'
      });
      allBooks = await fileRes.json();
    } else {
      allBooks = [];
      await createDriveFile(allBooks);
    }
    selectedIds.clear();
    currentPage = 1;
    renderBooks();
    setSyncStatus('Googleドライブと同期済み');
  } catch (err) {
    console.error(err);
    setSyncStatus('同期エラー');
    alert('Googleドライブからのデータ読み込みに失敗しました。');
  }
}

async function createDriveFile(initialData) {
  const metadata = {
    name: DATA_FILE_NAME,
    parents: ['appDataFolder']
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([JSON.stringify(initialData)], { type: 'application/json' }));

  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken },
    body: form
  });
  const data = await res.json();
  driveFileId = data.id;
}

async function saveBooksToDrive() {
  if (!driveFileId) return;
  setSyncStatus('保存中...', true);
  try {
    await fetch('https://www.googleapis.com/upload/drive/v3/files/' + driveFileId + '?uploadType=media', {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(allBooks)
    });
    setSyncStatus('Googleドライブと同期済み');
  } catch (err) {
    console.error(err);
    setSyncStatus('保存エラー');
    alert('データの保存に失敗しました。');
  }
}

// 新規アイテムの追加（重複防止チェック付き）
bookForm.onsubmit = async (e) => {
  e.preventDefault();
  const cleanCode = normalizeIsbn(isbnInput.value);
  const newTitle = titleInput.value.trim();

  // 1. コード重複チェック
  const dupByCode = findDuplicateByCode(cleanCode);
  if (dupByCode) {
    const proceed = confirm(
      '⚠️ 同じISBN/JANコード (' + cleanCode + ') のアイテムが既に登録されています。\n\n' +
      '登録済タイトル: 「' + dupByCode.title + '」\n\n' +
      'それでも重複して登録しますか？（キャンセルで中止します）'
    );
    if (!proceed) return;
  } else {
    // 2. タイトル完全一致重複チェック
    const dupByTitle = findDuplicateByTitle(newTitle);
    if (dupByTitle) {
      const proceedTitle = confirm(
        '⚠️ 同じタイトル「' + dupByTitle.title + '」が既に登録されています。\n\n' +
        'それでも登録しますか？（別巻・買い直し等の場合はOKを押してください）'
      );
      if (!proceedTitle) return;
    }
  }

  const submitBtn = document.getElementById('submit-btn');
  submitBtn.disabled = true;

  try {
    const priceInput = document.getElementById('purchase-price').value;

    let parsedTags = parseTags(tagsInput.value);
    const videoSub = detectVideoFormatTags(newTitle);
    if (videoSub.includes('#VIDEO')) {
      parsedTags = parsedTags.filter((t) => t !== '#CD');
      parsedTags = ['#VIDEO', ...videoSub.filter((t) => t !== '#VIDEO'), ...parsedTags.filter((t) => t !== '#VIDEO')];
      parsedTags = [...new Set(parsedTags)];
    }
    if (!parsedTags.some((t) => MEDIA_ROOT_TAGS.includes(t))) {
      parsedTags.unshift(detectMediaTag(cleanCode, newTitle));
    }

    const newBook = {
      id: crypto.randomUUID(),
      isbn: cleanCode,
      title: newTitle,
      author: document.getElementById('author').value,
      publisher: document.getElementById('publisher').value,
      pubdate: formatPubdate(pubdateInput.value),
      tags: parsedTags,
      status: document.getElementById('status').value,
      ownership: document.getElementById('ownership').value,
      purchaseDate: document.getElementById('purchase-date').value || '',
      purchasePrice: priceInput !== '' ? Number(priceInput) : null,
      memo: document.getElementById('memo').value,
      createdAt: new Date().toISOString()
    };

    allBooks.unshift(newBook);
    bookForm.reset();
    document.getElementById('status').value = 'done';
    document.getElementById('ownership').value = 'owned';
    isbnInput.value = '';
    setIsbnMessage('');

    await saveBooksToDrive();
    await loadBooksFromDrive();
  } finally {
    submitBtn.disabled = false;
  }
};

// ==========================
// 編集モーダル＆削除機能
// ==========================
window.openEditModal = (bookId) => {
  const target = allBooks.find((b) => b.id === bookId);
  if (!target) return;

  document.getElementById('edit-id').value = target.id;
  document.getElementById('edit-title').value = target.title || '';
  document.getElementById('edit-author').value = target.author || '';
  document.getElementById('edit-publisher').value = target.publisher || '';
  document.getElementById('edit-pubdate').value = target.pubdate || '';
  document.getElementById('edit-isbn').value = target.isbn || '';
  document.getElementById('edit-tags').value = getItemTags(target).join(' ');
  document.getElementById('edit-status').value = target.status || 'done';
  document.getElementById('edit-ownership').value = target.ownership || 'owned';
  document.getElementById('edit-purchase-date').value = target.purchaseDate || '';
  document.getElementById('edit-purchase-price').value =
    target.purchasePrice !== null && target.purchasePrice !== undefined ? target.purchasePrice : '';
  document.getElementById('edit-memo').value = target.memo || '';

  editModal.classList.remove('hidden');
};

function closeEditModal() {
  editModal.classList.add('hidden');
}

closeEditBtn.onclick = closeEditModal;
cancelEditBtn.onclick = closeEditModal;

editModal.addEventListener('click', (e) => {
  if (e.target === editModal) closeEditModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !editModal.classList.contains('hidden')) {
    closeEditModal();
  }
});

// 編集モーダル内からの削除
modalDeleteBtn.onclick = async () => {
  const bookId = document.getElementById('edit-id').value;
  const target = allBooks.find((b) => b.id === bookId);
  if (!target) return;

  if (confirm('「' + target.title + '」を削除しますか？')) {
    allBooks = allBooks.filter((b) => b.id !== bookId);
    selectedIds.delete(bookId);
    closeEditModal();
    renderBooks();
    await saveBooksToDrive();
  }
};

editForm.onsubmit = async (e) => {
  e.preventDefault();
  const bookId = document.getElementById('edit-id').value;
  const target = allBooks.find((b) => b.id === bookId);
  if (!target) return;

  const cleanCode = normalizeIsbn(document.getElementById('edit-isbn').value);
  const dupByCode = findDuplicateByCode(cleanCode, bookId);
  if (dupByCode) {
    const ok = confirm('同じコード (' + cleanCode + ') が別のアイテム「' + dupByCode.title + '」に登録されています。このまま保存しますか？');
    if (!ok) return;
  }

  saveEditBtn.disabled = true;
  try {
    const editTitle = document.getElementById('edit-title').value.trim();
    const priceInput = document.getElementById('edit-purchase-price').value;
    const parsedTags = parseTags(document.getElementById('edit-tags').value);
    if (!parsedTags.some((t) => MEDIA_ROOT_TAGS.includes(t))) {
      parsedTags.unshift(detectMediaTag(cleanCode, editTitle));
    }

    target.title = editTitle;
    target.author = document.getElementById('edit-author').value;
    target.publisher = document.getElementById('edit-publisher').value;
    target.pubdate = formatPubdate(document.getElementById('edit-pubdate').value);
    target.isbn = cleanCode;
    target.tags = parsedTags;
    target.status = document.getElementById('edit-status').value;
    target.ownership = document.getElementById('edit-ownership').value;
    target.purchaseDate = document.getElementById('edit-purchase-date').value || '';
    target.purchasePrice = priceInput !== '' ? Number(priceInput) : null;
    target.memo = document.getElementById('edit-memo').value;
    target.updatedAt = new Date().toISOString();

    closeEditModal();
    renderBooks();
    await saveBooksToDrive();
  } finally {
    saveEditBtn.disabled = false;
  }
};

// 単体削除
window.deleteBook = async (bookId) => {
  const target = allBooks.find((b) => b.id === bookId);
  const name = target ? '「' + target.title + '」' : 'このアイテム';
  if (confirm(name + 'を削除しますか？')) {
    allBooks = allBooks.filter((b) => b.id !== bookId);
    selectedIds.delete(bookId);
    renderBooks();
    await saveBooksToDrive();
  }
};

// ==========================
// 複数選択・一括削除・重複整理
// ==========================
window.toggleSelectBook = (bookId, checked) => {
  if (checked) {
    selectedIds.add(bookId);
  } else {
    selectedIds.delete(bookId);
  }
  updateBulkBarState();
};

selectPageAll.onchange = () => {
  const isChecked = selectPageAll.checked;
  currentPagedIds.forEach((id) => {
    if (isChecked) selectedIds.add(id);
    else selectedIds.delete(id);
  });
  renderBooks();
};

function updateBulkBarState() {
  const count = selectedIds.size;
  deleteSelectedBtn.textContent = '🗑 選択した項目を削除 (' + count + ')';
  deleteSelectedBtn.disabled = count === 0;

  if (currentPagedIds.length === 0) {
    selectPageAll.checked = false;
    selectPageAll.disabled = true;
  } else {
    selectPageAll.disabled = false;
    selectPageAll.checked = currentPagedIds.every((id) => selectedIds.has(id));
  }
}

deleteSelectedBtn.onclick = async () => {
  const count = selectedIds.size;
  if (count === 0) return;
  if (!confirm('選択した ' + count + ' 件のアイテムをまとめて削除しますか？（この操作は取り消せません）')) {
    return;
  }
  allBooks = allBooks.filter((b) => !selectedIds.has(b.id));
  selectedIds.clear();
  renderBooks();
  await saveBooksToDrive();
};

// 既存データの重複検出＆一括クリーンアップ（古い方を残す or 新しい方を残す：ここでは先に登録したデータを優先しつつ最新のものを残す）
cleanDuplicatesBtn.onclick = async () => {
  const seenCodes = new Map();
  const duplicateIds = [];

  // 登録日時の古い順から走査し、後から重複登録された同一ISBN/JANコードを検出
  const chronological = allBooks.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

  chronological.forEach((item) => {
    const code = normalizeIsbn(item.isbn);
    if (!code) return;
    if (seenCodes.has(code)) {
      duplicateIds.push(item.id);
    } else {
      seenCodes.set(code, item);
    }
  });

  if (duplicateIds.length === 0) {
    alert('同じISBN/JANコードを持つ重複データは見つかりませんでした。');
    return;
  }

  const dupTitles = allBooks
    .filter((b) => duplicateIds.includes(b.id))
    .slice(0, 5)
    .map((b) => '・' + b.title + ' (' + b.isbn + ')')
    .join('\n');

  const moreNote = duplicateIds.length > 5 ? '\n...他 ' + (duplicateIds.length - 5) + ' 件' : '';
  const ok = confirm(
    '同じISBN/JANコードを持つ重複データが ' + duplicateIds.length + ' 件見つかりました。\n\n' +
    dupTitles + moreNote + '\n\n' +
    '各コードにつき最初の1件だけを残して、重複分の ' + duplicateIds.length + ' 件を削除しますか？'
  );

  if (!ok) return;

  const removeSet = new Set(duplicateIds);
  allBooks = allBooks.filter((b) => !removeSet.has(b.id));
  duplicateIds.forEach((id) => selectedIds.delete(id));
  renderBooks();
  await saveBooksToDrive();
  alert(duplicateIds.length + ' 件の重複データを削除しました。');
};

// タグクリック絞り込み
window.filterByTag = (tag) => {
  if (MEDIA_ROOT_TAGS.includes(tag)) {
    setActiveMediaTag(tag);
    return;
  }
  if (searchInput.value.trim() === tag) {
    searchInput.value = '';
  } else {
    searchInput.value = tag;
  }
  currentPage = 1;
  renderBooks();
};

window.goToPage = (page) => {
  currentPage = page;
  renderBooks();
  document.getElementById('media-tabs').scrollIntoView({ behavior: 'smooth', block: 'start' });
};

window.changeStatus = async (bookId, newStatus) => {
  const target = allBooks.find((b) => b.id === bookId);
  if (target) {
    target.status = newStatus;
    renderBooks();
    await saveBooksToDrive();
  }
};

window.changeOwnership = async (bookId, newOwnership) => {
  const target = allBooks.find((b) => b.id === bookId);
  if (target) {
    target.ownership = newOwnership;
    renderBooks();
    await saveBooksToDrive();
  }
};

function updateTabCounts() {
  let bookCount = 0;
  let cdCount = 0;
  let videoCount = 0;
  allBooks.forEach((item) => {
    const tags = getItemTags(item);
    if (tags.includes('#書籍')) bookCount++;
    if (tags.includes('#CD')) cdCount++;
    if (tags.includes('#VIDEO')) videoCount++;
  });
  document.getElementById('count-book').textContent = bookCount;
  document.getElementById('count-cd').textContent = cdCount;
  document.getElementById('count-video').textContent = videoCount;
  document.getElementById('count-all').textContent = allBooks.length;
}

function renderPager(totalItems, totalPages) {
  if (totalItems <= ITEMS_PER_PAGE) {
    pagerTop.classList.add('hidden');
    pagerBottom.classList.add('hidden');
    return;
  }

  const startItem = (currentPage - 1) * ITEMS_PER_PAGE + 1;
  const endItem = Math.min(currentPage * ITEMS_PER_PAGE, totalItems);

  const prevDisabled = currentPage <= 1 ? 'disabled' : '';
  const nextDisabled = currentPage >= totalPages ? 'disabled' : '';

  const html =
    '<button type="button" class="secondary pager-btn" ' + prevDisabled + ' onclick="goToPage(' + (currentPage - 1) + ')">◀ 前へ</button>' +
    '<span class="pager-info">' + currentPage + ' / ' + totalPages + ' ページ（' + startItem + '〜' + endItem + '件 / 全' + totalItems + '件）</span>' +
    '<button type="button" class="secondary pager-btn" ' + nextDisabled + ' onclick="goToPage(' + (currentPage + 1) + ')">次へ ▶</button>';

  pagerTop.innerHTML = html;
  pagerBottom.innerHTML = html;
  pagerTop.classList.remove('hidden');
  pagerBottom.classList.remove('hidden');
}

function sortItems(items, order) {
  const copied = items.slice();

  copied.sort((a, b) => {
    if (order === 'created_desc') {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    }
    if (order === 'created_asc') {
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    }
    if (order === 'pubdate_desc' || order === 'pubdate_asc') {
      const numA = dateToComparableNumber(a.pubdate);
      const numB = dateToComparableNumber(b.pubdate);
      if (numA === null && numB === null) return 0;
      if (numA === null) return 1;
      if (numB === null) return -1;
      return order === 'pubdate_desc' ? numB - numA : numA - numB;
    }
    if (order === 'purchase_desc' || order === 'purchase_asc') {
      const numA = dateToComparableNumber(a.purchaseDate);
      const numB = dateToComparableNumber(b.purchaseDate);
      if (numA === null && numB === null) return 0;
      if (numA === null) return 1;
      if (numB === null) return -1;
      return order === 'purchase_desc' ? numB - numA : numA - numB;
    }
    if (order === 'title_asc') {
      return String(a.title || '').localeCompare(String(b.title || ''), 'ja');
    }
    if (order === 'price_desc') {
      const pA = a.purchasePrice !== null && a.purchasePrice !== undefined && a.purchasePrice !== '' ? Number(a.purchasePrice) : -1;
      const pB = b.purchasePrice !== null && b.purchasePrice !== undefined && b.purchasePrice !== '' ? Number(b.purchasePrice) : -1;
      return pB - pA;
    }
    return 0;
  });

  return copied;
}

function renderBooks() {
  updateTabCounts();

  const keyword = searchInput.value.trim().toLowerCase();
  const statusFilter = filterStatus.value;
  const ownershipFilter = filterOwnership.value;
  const currentSort = sortOrder ? sortOrder.value : 'created_desc';

  const filtered = allBooks.filter((b) => {
    const ownership = b.ownership || 'owned';
    const bookTags = getItemTags(b);

    if (activeMediaTag !== 'all' && !bookTags.includes(activeMediaTag)) {
      return false;
    }

    const matchText =
      !keyword ||
      b.title.toLowerCase().includes(keyword) ||
      (b.author && b.author.toLowerCase().includes(keyword)) ||
      (b.publisher && b.publisher.toLowerCase().includes(keyword)) ||
      (b.pubdate && b.pubdate.toLowerCase().includes(keyword)) ||
      (b.isbn && b.isbn.toLowerCase().includes(keyword)) ||
      (b.memo && b.memo.toLowerCase().includes(keyword)) ||
      bookTags.some((t) => t.toLowerCase().includes(keyword));

    const matchStatus = statusFilter === 'all' || b.status === statusFilter;
    const matchOwnership = ownershipFilter === 'all' || ownership === ownershipFilter;
    return matchText && matchStatus && matchOwnership;
  });

  if (filtered.length === 0) {
    currentPagedIds = [];
    updateBulkBarState();
    pagerTop.classList.add('hidden');
    pagerBottom.classList.add('hidden');
    bookList.innerHTML = '<div class="empty-state">表示できるアイテムがありません。（上のフォームから追加するか、タブ・検索条件を変更してください）</div>';
    return;
  }

  const sorted = sortItems(filtered, currentSort);

  const totalPages = Math.ceil(sorted.length / ITEMS_PER_PAGE);
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;

  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const pagedItems = sorted.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  currentPagedIds = pagedItems.map((b) => b.id);

  updateBulkBarState();
  renderPager(sorted.length, totalPages);

  const statusLabels = { unread: '未読・未視聴', reading: '読書・視聴中', done: '読了・視聴済' };
  const ownershipLabels = { owned: '保有: 有り', unowned: '保有: 無し' };

  bookList.innerHTML = pagedItems.map((book) => {
    const ownership = book.ownership || 'owned';
    const bookTags = getItemTags(book);
    const isChecked = selectedIds.has(book.id);

    const metaItems = ['著者/制作: ' + escapeHtml(book.author || '不明')];
    if (book.publisher) metaItems.push('出版/発売元: ' + escapeHtml(book.publisher));
    if (book.pubdate) metaItems.push('発売: ' + escapeHtml(book.pubdate));
    if (book.purchaseDate) metaItems.push('購入日: ' + escapeHtml(book.purchaseDate));
    if (book.purchasePrice !== null && book.purchasePrice !== undefined && book.purchasePrice !== '') {
      metaItems.push('価格: ¥' + Number(book.purchasePrice).toLocaleString());
    }
    if (book.isbn) metaItems.push('コード: ' + escapeHtml(book.isbn));

    const tagsHtml = bookTags.map((tag) => {
      let cls = 'tag-genre';
      if (tag === '#書籍') cls = 'tag-book';
      else if (tag === '#CD') cls = 'tag-cd';
      else if (tag === '#VIDEO' || tag === '#DVD' || tag === '#Blu-ray' || tag === '#4K-UHD') cls = 'tag-video';

      const safeTag = escapeHtml(tag);
      return '<button type="button" class="tag-chip ' + cls + '" onclick="filterByTag(\'' + safeTag + '\')" title="このタグで絞り込み">' + safeTag + '</button>';
    }).join('');

    const itemClass = (ownership === 'unowned' ? 'book-item is-unowned' : 'book-item') + (isChecked ? ' is-selected' : '');
    const memoHtml = book.memo ? '<p class="book-memo">' + escapeHtml(book.memo) + '</p>' : '';

    return (
      '<div class="' + itemClass + '">' +
        '<div class="book-check">' +
          '<input type="checkbox" aria-label="選択" ' + (isChecked ? 'checked' : '') + ' onchange="toggleSelectBook(\'' + book.id + '\', this.checked)">' +
        '</div>' +
        '<div class="book-info">' +
          '<div class="badge-row">' +
            '<span class="badge status-' + book.status + '">' + (statusLabels[book.status] || '読了') + '</span>' +
            '<span class="badge ownership-' + ownership + '">' + ownershipLabels[ownership] + '</span>' +
          '</div>' +
          '<strong class="book-title">' + escapeHtml(book.title) + '</strong>' +
          '<div class="book-meta">' + metaItems.join(' | ') + '</div>' +
          '<div class="tag-row">' + tagsHtml + '</div>' +
          memoHtml +
        '</div>' +
        '<div class="book-actions">' +
          '<select onchange="changeStatus(\'' + book.id + '\', this.value)" class="status-select" aria-label="ステータス">' +
            '<option value="unread" ' + (book.status === 'unread' ? 'selected' : '') + '>未読・未視聴</option>' +
            '<option value="reading" ' + (book.status === 'reading' ? 'selected' : '') + '>読書・視聴中</option>' +
            '<option value="done" ' + (book.status === 'done' ? 'selected' : '') + '>読了・視聴済</option>' +
          '</select>' +
          '<select onchange="changeOwnership(\'' + book.id + '\', this.value)" class="status-select" aria-label="保有ステータス">' +
            '<option value="owned" ' + (ownership === 'owned' ? 'selected' : '') + '>保有: 有り</option>' +
            '<option value="unowned" ' + (ownership === 'unowned' ? 'selected' : '') + '>保有: 無し</option>' +
          '</select>' +
          '<div class="action-btn-row">' +
            '<button type="button" class="secondary small-btn" onclick="openEditModal(\'' + book.id + '\')">編集</button>' +
            '<button type="button" class="danger small-btn" onclick="deleteBook(\'' + book.id + '\')">削除</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

searchInput.oninput = () => {
  currentPage = 1;
  renderBooks();
};
filterStatus.onchange = () => {
  currentPage = 1;
  renderBooks();
};
filterOwnership.onchange = () => {
  currentPage = 1;
  renderBooks();
};
sortOrder.onchange = () => {
  currentPage = 1;
  renderBooks();
};
// --- END OF app.js (v1.4.0) ---