window.__APP_LOADED__ = true;

const SCOPES = 'https://www.googleapis.com/auth/drive.appdata';
const DATA_FILE_NAME = 'my_bookshelf_data.json';
const ITEMS_PER_PAGE = 50;

let tokenClient = null;
let accessToken = null;
let driveFileId = null;
let allBooks = [];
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
const pagerTop = document.getElementById('pager-top');
const pagerBottom = document.getElementById('pager-bottom');
const mediaTabs = document.querySelectorAll('.media-tab');

const isbnInput = document.getElementById('isbn-input');
const fetchIsbnBtn = document.getElementById('fetch-isbn-btn');
const scanBarcodeBtn = document.getElementById('scan-barcode-btn');
const stopScanBtn = document.getElementById('stop-scan-btn');
const scannerWrapper = document.getElementById('scanner-wrapper');
const isbnMessage = document.getElementById('isbn-message');
const tagsInput = document.getElementById('tags');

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

// ロゴクリックでページ全体をリロード
if (appLogo) {
  appLogo.onclick = () => {
    location.reload();
  };
}

// 「再読込」クリックで一覧データを再取得（未ログイン時はページリロード）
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
  if (accessToken) {
    google.accounts.oauth2.revoke(accessToken);
  }
  accessToken = null;
  driveFileId = null;
  allBooks = [];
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

// タグ整形・自動判定ヘルパー
function parseTags(rawText) {
  if (!rawText) return [];
  const parts = rawText
    .split(/[\s,、]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : '#' + t));
  return [...new Set(parts)];
}

function detectMediaTag(code) {
  const clean = normalizeIsbn(code);
  if (clean.length === 13 && (clean.startsWith('49') || clean.startsWith('45'))) {
    return '#CD';
  }
  return '#書籍';
}

function getItemTags(item) {
  return Array.isArray(item.tags) && item.tags.length > 0
    ? item.tags
    : [detectMediaTag(item.isbn)];
}

function applyAutoMediaTag(code) {
  const autoTag = detectMediaTag(code);
  const currentTags = parseTags(tagsInput.value).filter((t) => t !== '#書籍' && t !== '#CD');
  tagsInput.value = [autoTag, ...currentTags].join(' ');
}

// ISBN / JAN 検索・書誌情報自動補完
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
  applyAutoMediaTag(code);
  setIsbnMessage('書誌・メディア情報を検索中...', 'info');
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
        pubdate: (sources.find((s) => s.pubdate) || {}).pubdate || ''
      };

      if (merged.title) document.getElementById('title').value = merged.title;
      if (merged.author) document.getElementById('author').value = merged.author;
      if (merged.publisher) document.getElementById('publisher').value = merged.publisher;

      const memoEl = document.getElementById('memo');
      if (merged.pubdate && !memoEl.value.trim()) {
        memoEl.value = '出版年月: ' + merged.pubdate;
      }

      const missingNote = !merged.publisher ? '（※出版社データなし・手動補完可）' : '';
      setIsbnMessage('取得完了: 「' + merged.title + '」を反映しました ' + missingNote, 'success');
    } else {
      setIsbnMessage('該当する書誌・CD情報が見つかりませんでした（自動タグは付与済）。手動で入力してください。', 'error');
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

  const cleanAuthor = summary.author ? summary.author.replace(/,\s*/g, ' ').trim() : '';
  if (!summary.title && !cleanAuthor && !publisher) return null;

  return {
    title: summary.title || '',
    author: cleanAuthor,
    publisher: publisher,
    pubdate: summary.pubdate || ''
  };
}

async function fetchFromGoogleBooks(isbn) {
  const res = await fetch('https://www.googleapis.com/books/v1/volumes?q=isbn:' + isbn);
  const data = await res.json();
  if (!data.items || data.items.length === 0) return null;

  const info = data.items[0].volumeInfo || {};
  return {
    title: info.title || '',
    author: info.authors ? info.authors.join(', ') : '',
    publisher: info.publisher || '',
    pubdate: info.publishedDate || ''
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

  const title = titleEl && titleEl.textContent ? titleEl.textContent.trim() : '';
  const author = creatorEl && creatorEl.textContent ? creatorEl.textContent.trim() : '';
  const publisher = publisherEl && publisherEl.textContent ? publisherEl.textContent.trim() : '';

  if (!title && !author && !publisher) return null;

  return {
    title: title,
    author: author.replace(/,\s*/g, ' '),
    publisher: publisher,
    pubdate: ''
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
        const isCdJan = clean.length === 13 && (clean.startsWith('49') || clean.startsWith('45'));

        if (isBookIsbn || isCdJan) {
          await stopBarcodeScanner();
          await lookupBookByIsbn(clean);
        } else {
          setIsbnMessage('読み取り中（別コード検知: ' + clean + '）... 978(書籍) または 49/45(CD) を映してください', 'info');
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

bookForm.onsubmit = async (e) => {
  e.preventDefault();
  const submitBtn = document.getElementById('submit-btn');
  submitBtn.disabled = true;

  try {
    const cleanCode = normalizeIsbn(isbnInput.value);
    const priceInput = document.getElementById('purchase-price').value;

    const parsedTags = parseTags(tagsInput.value);
    if (!parsedTags.includes('#書籍') && !parsedTags.includes('#CD')) {
      parsedTags.unshift(detectMediaTag(cleanCode));
    }

    const newBook = {
      id: crypto.randomUUID(),
      isbn: cleanCode,
      title: document.getElementById('title').value,
      author: document.getElementById('author').value,
      publisher: document.getElementById('publisher').value,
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
    isbnInput.value = '';
    setIsbnMessage('');

    await saveBooksToDrive();
    await loadBooksFromDrive();
  } finally {
    submitBtn.disabled = false;
  }
};

window.filterByTag = (tag) => {
  if (tag === '#書籍' || tag === '#CD') {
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

window.deleteBook = async (bookId) => {
  if (confirm('このアイテムを削除しますか？')) {
    allBooks = allBooks.filter((b) => b.id !== bookId);
    renderBooks();
    await saveBooksToDrive();
  }
};

function updateTabCounts() {
  let bookCount = 0;
  let cdCount = 0;
  allBooks.forEach((item) => {
    const tags = getItemTags(item);
    if (tags.includes('#書籍')) bookCount++;
    if (tags.includes('#CD')) cdCount++;
  });
  document.getElementById('count-book').textContent = bookCount;
  document.getElementById('count-cd').textContent = cdCount;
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

function renderBooks() {
  updateTabCounts();

  const keyword = searchInput.value.trim().toLowerCase();
  const statusFilter = filterStatus.value;
  const ownershipFilter = filterOwnership.value;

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
      (b.isbn && b.isbn.toLowerCase().includes(keyword)) ||
      (b.memo && b.memo.toLowerCase().includes(keyword)) ||
      bookTags.some((t) => t.toLowerCase().includes(keyword));

    const matchStatus = statusFilter === 'all' || b.status === statusFilter;
    const matchOwnership = ownershipFilter === 'all' || ownership === ownershipFilter;
    return matchText && matchStatus && matchOwnership;
  });

  if (filtered.length === 0) {
    pagerTop.classList.add('hidden');
    pagerBottom.classList.add('hidden');
    bookList.innerHTML = '<div class="empty-state">表示できるアイテムがありません。（上のフォームから追加するか、タブ・検索条件を変更してください）</div>';
    return;
  }

  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;

  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const pagedItems = filtered.slice(startIndex, startIndex + ITEMS_PER_PAGE);

  renderPager(filtered.length, totalPages);

  const statusLabels = { unread: '未読', reading: '読書中', done: '読了' };
  const ownershipLabels = { owned: '保有: 有り', unowned: '保有: 無し' };

  bookList.innerHTML = pagedItems.map((book) => {
    const ownership = book.ownership || 'owned';
    const bookTags = getItemTags(book);

    const metaItems = ['著者/アーティスト: ' + escapeHtml(book.author || '不明')];
    if (book.publisher) metaItems.push('出版社/レーベル: ' + escapeHtml(book.publisher));
    if (book.purchaseDate) metaItems.push('購入日: ' + escapeHtml(book.purchaseDate));
    if (book.purchasePrice !== null && book.purchasePrice !== undefined && book.purchasePrice !== '') {
      metaItems.push('価格: ¥' + Number(book.purchasePrice).toLocaleString());
    }
    if (book.isbn) metaItems.push('コード: ' + escapeHtml(book.isbn));

    const tagsHtml = bookTags.map((tag) => {
      const cls = tag === '#CD' ? 'tag-cd' : 'tag-book';
      const safeTag = escapeHtml(tag);
      return '<button type="button" class="tag-chip ' + cls + '" onclick="filterByTag(\'' + safeTag + '\')" title="このタグで絞り込み">' + safeTag + '</button>';
    }).join('');

    const itemClass = ownership === 'unowned' ? 'book-item is-unowned' : 'book-item';
    const memoHtml = book.memo ? '<p class="book-memo">' + escapeHtml(book.memo) + '</p>' : '';

    return (
      '<div class="' + itemClass + '">' +
        '<div class="book-info">' +
          '<div class="badge-row">' +
            '<span class="badge status-' + book.status + '">' + statusLabels[book.status] + '</span>' +
            '<span class="badge ownership-' + ownership + '">' + ownershipLabels[ownership] + '</span>' +
          '</div>' +
          '<strong class="book-title">' + escapeHtml(book.title) + '</strong>' +
          '<div class="book-meta">' + metaItems.join(' | ') + '</div>' +
          '<div class="tag-row">' + tagsHtml + '</div>' +
          memoHtml +
        '</div>' +
        '<div class="book-actions">' +
          '<select onchange="changeStatus(\'' + book.id + '\', this.value)" class="status-select" aria-label="読書ステータス">' +
            '<option value="unread" ' + (book.status === 'unread' ? 'selected' : '') + '>未読</option>' +
            '<option value="reading" ' + (book.status === 'reading' ? 'selected' : '') + '>読書中</option>' +
            '<option value="done" ' + (book.status === 'done' ? 'selected' : '') + '>読了</option>' +
          '</select>' +
          '<select onchange="changeOwnership(\'' + book.id + '\', this.value)" class="status-select" aria-label="保有ステータス">' +
            '<option value="owned" ' + (ownership === 'owned' ? 'selected' : '') + '>保有: 有り</option>' +
            '<option value="unowned" ' + (ownership === 'unowned' ? 'selected' : '') + '>保有: 無し</option>' +
          '</select>' +
          '<button class="danger" onclick="deleteBook(\'' + book.id + '\')">削除</button>' +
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
// --- END OF app.js (v1.3.5) ---