const SCOPES = 'https://www.googleapis.com/auth/drive.appdata';
const DATA_FILE_NAME = 'my_bookshelf_data.json';

let tokenClient = null;
let accessToken = null;
let driveFileId = null;
let allBooks = [];
let html5QrCode = null;
let isScanning = false;

// DOM要素
const loginBtn = document.getElementById('login-btn');
const reloadBtn = document.getElementById('reload-btn');
const logoutBtn = document.getElementById('logout-btn');
const userInfo = document.getElementById('user-info');
const syncStatus = document.getElementById('sync-status');
const guestView = document.getElementById('guest-view');
const appView = document.getElementById('app-view');
const bookForm = document.getElementById('book-form');
const bookList = document.getElementById('book-list');
const searchInput = document.getElementById('search-input');
const filterStatus = document.getElementById('filter-status');
const filterOwnership = document.getElementById('filter-ownership');

// ISBN関連DOM
const isbnInput = document.getElementById('isbn-input');
const fetchIsbnBtn = document.getElementById('fetch-isbn-btn');
const scanBarcodeBtn = document.getElementById('scan-barcode-btn');
const stopScanBtn = document.getElementById('stop-scan-btn');
const scannerWrapper = document.getElementById('scanner-wrapper');
const isbnMessage = document.getElementById('isbn-message');

// config.json の読み込みと Google認証クライアントの初期化
window.onload = async () => {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`config.json の読み込みに失敗 (${res.status})`);
    const config = await res.json();

    if (!config.CLIENT_ID || config.CLIENT_ID.startsWith('YOUR_')) {
      throw new Error('config.json に有効な CLIENT_ID が設定されていません');
    }

    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: config.CLIENT_ID,
      scope: SCOPES,
      callback: async (tokenResponse) => {
        if (tokenResponse.error) {
          alert('認証エラーが発生しました');
          return;
        }
        accessToken = tokenResponse.access_token;
        onLoginSuccess();
      },
    });

    loginBtn.textContent = 'Googleでログイン';
    loginBtn.disabled = false;
  } catch (err) {
    console.error(err);
    loginBtn.textContent = '設定エラー';
    alert(`初期化エラー: ${err.message}`);
  }
};

loginBtn.onclick = () => {
  if (!tokenClient) return;
  tokenClient.requestAccessToken({ prompt: '' });
};

// ページ全体を再読み込み
reloadBtn.onclick = () => {
  location.reload();
};

logoutBtn.onclick = async () => {
  await stopBarcodeScanner();
  if (accessToken) {
    google.accounts.oauth2.revoke(accessToken);
  }
  accessToken = null;
  driveFileId = null;
  allBooks = [];
  loginBtn.classList.remove('hidden');
  userInfo.classList.add('hidden');
  guestView.classList.remove('hidden');
  appView.classList.add('hidden');
  bookList.innerHTML = '';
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

// ==========================
// ISBN 検索・自動補完ロジック
// ==========================
function setIsbnMessage(text, type = 'info') {
  isbnMessage.textContent = text;
  isbnMessage.className = `isbn-message ${type}`;
}

function normalizeIsbn(raw) {
  return raw.replace(/[^0-9Xx]/g, '').toUpperCase();
}

async function lookupBookByIsbn(rawIsbn) {
  const isbn = normalizeIsbn(rawIsbn);
  if (isbn.length !== 10 && isbn.length !== 13) {
    setIsbnMessage('ISBNは10桁または13桁の数字で入力してください。', 'error');
    return;
  }

  isbnInput.value = isbn;
  setIsbnMessage('書誌情報を検索中...', 'info');
  fetchIsbnBtn.disabled = true;

  try {
    let bookData = await fetchFromOpenBD(isbn);
    if (!bookData) {
      bookData = await fetchFromGoogleBooks(isbn);
    }

    if (bookData) {
      if (bookData.title) document.getElementById('title').value = bookData.title;
      if (bookData.author) document.getElementById('author').value = bookData.author;
      if (bookData.publisher) document.getElementById('publisher').value = bookData.publisher;
      setIsbnMessage(`取得完了: 「${bookData.title}」を反映しました。`, 'success');
    } else {
      setIsbnMessage('該当する書籍情報が見つかりませんでした。手動で入力してください。', 'error');
    }
  } catch (err) {
    console.error(err);
    setIsbnMessage('書誌情報の取得中に通信エラーが発生しました。', 'error');
  } finally {
    fetchIsbnBtn.disabled = false;
  }
}

async function fetchFromOpenBD(isbn) {
  const res = await fetch(`https://api.openbd.jp/v1/get?isbn=${isbn}`);
  const data = await res.json();
  if (!data || !data[0] || !data[0].summary) return null;

  const summary = data[0].summary;
  const cleanAuthor = summary.author
    ? summary.author.replace(/,\s*/g, ' ').trim()
    : '';

  return {
    title: summary.title || '',
    author: cleanAuthor,
    publisher: summary.publisher || ''
  };
}

async function fetchFromGoogleBooks(isbn) {
  const res = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
  const data = await res.json();
  if (!data.items || data.items.length === 0) return null;

  const info = data.items[0].volumeInfo;
  return {
    title: info.title || '',
    author: info.authors ? info.authors.join(', ') : '',
    publisher: info.publisher || ''
  };
}

fetchIsbnBtn.onclick = () => lookupBookByIsbn(isbnInput.value);

isbnInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    lookupBookByIsbn(isbnInput.value);
  }
});

// ==========================
// バーコードスキャナー制御（高精細・オートフォーカス対応版）
// ==========================
scanBarcodeBtn.onclick = async () => {
  if (isScanning) return;
  scannerWrapper.classList.remove('hidden');
  setIsbnMessage('カメラを起動しています...', 'info');

  try {
    html5QrCode = new Html5Qrcode("barcode-reader", {
      experimentalFeatures: {
        useBarCodeDetectorIfSupported: true
      },
      verbose: false
    });

    await html5QrCode.start(
      { facingMode: "environment" },
      {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const width = Math.floor(viewfinderWidth * 0.85);
          const height = Math.floor(Math.min(viewfinderHeight * 0.45, 160));
          return { width, height };
        },
        videoConstraints: {
          facingMode: "environment",
          width: { ideal: 1280 },
          height: { ideal: 720 },
          focusMode: { ideal: "continuous" }
        },
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8
        ]
      },
      async (decodedText) => {
        const clean = normalizeIsbn(decodedText);
        if (clean.length === 13 && (clean.startsWith('978') || clean.startsWith('979'))) {
          await stopBarcodeScanner();
          await lookupBookByIsbn(clean);
        } else {
          setIsbnMessage(`読み取り中（別コード検知: ${clean}）... 上段の978バーコードを映してください`, 'info');
        }
      },
      () => {}
    );

    isScanning = true;
    setIsbnMessage('裏表紙の上段バーコード（978...）を少し離して映してください。', 'info');
  } catch (err) {
    console.error(err);
    scannerWrapper.classList.add('hidden');
    setIsbnMessage(`カメラ起動エラー: ${err.message || err}`, 'error');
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

// ==========================
// Google Drive 同期処理
// ==========================
async function loadBooksFromDrive() {
  setSyncStatus('読み込み中...', true);
  try {
    const query = encodeURIComponent(`name = '${DATA_FILE_NAME}' and 'appDataFolder' in parents and trashed = false`);
    const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${query}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const searchData = await searchRes.json();

    if (searchData.files && searchData.files.length > 0) {
      driveFileId = searchData.files[0].id;
      const fileRes = await fetch(`https://www.googleapis.com/drive/v3/files/${driveFileId}?alt=media`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      allBooks = await fileRes.json();
    } else {
      allBooks = [];
      await createDriveFile(allBooks);
    }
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
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form
  });
  const data = await res.json();
  driveFileId = data.id;
}

async function saveBooksToDrive() {
  if (!driveFileId) return;
  setSyncStatus('保存中...', true);
  try {
    await fetch(`https://www.googleapis.com/upload/drive/v3/files/${driveFileId}?uploadType=media`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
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

// 書籍の追加（保存後にGoogleドライブから最新の一覧のみ再取得）
bookForm.onsubmit = async (e) => {
  e.preventDefault();
  const submitBtn = document.getElementById('submit-btn');
  submitBtn.disabled = true;

  try {
    const priceInput = document.getElementById('purchase-price').value;
    const newBook = {
      id: crypto.randomUUID(),
      isbn: normalizeIsbn(isbnInput.value),
      title: document.getElementById('title').value,
      author: document.getElementById('author').value,
      publisher: document.getElementById('publisher').value,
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

// 読書ステータス変更
window.changeStatus = async (bookId, newStatus) => {
  const target = allBooks.find(b => b.id === bookId);
  if (target) {
    target.status = newStatus;
    renderBooks();
    await saveBooksToDrive();
  }
};

// 保有ステータス変更
window.changeOwnership = async (bookId, newOwnership) => {
  const target = allBooks.find(b => b.id === bookId);
  if (target) {
    target.ownership = newOwnership;
    renderBooks();
    await saveBooksToDrive();
  }
};

// 削除
window.deleteBook = async (bookId) => {
  if (confirm('この本を削除しますか？')) {
    allBooks = allBooks.filter(b => b.id !== bookId);
    renderBooks();
    await saveBooksToDrive();
  }
};

// 描画処理
function renderBooks() {
  const keyword = searchInput.value.toLowerCase();
  const statusFilter = filterStatus.value;
  const ownershipFilter = filterOwnership.value;

  const filtered = allBooks.filter(b => {
    const ownership = b.ownership || 'owned';
    const matchText =
      b.title.toLowerCase().includes(keyword) ||
      (b.author && b.author.toLowerCase().includes(keyword)) ||
      (b.publisher && b.publisher.toLowerCase().includes(keyword)) ||
      (b.isbn && b.isbn.toLowerCase().includes(keyword)) ||
      (b.memo && b.memo.toLowerCase().includes(keyword));
    const matchStatus = statusFilter === 'all' || b.status === statusFilter;
    const matchOwnership = ownershipFilter === 'all' || ownership === ownershipFilter;
    return matchText && matchStatus && matchOwnership;
  });

  if (filtered.length === 0) {
    bookList.innerHTML = `<div class="empty-state">表示できる本がありません。（上のフォームから追加してください）</div>`;
    return;
  }

  const statusLabels = { unread: '未読', reading: '読書中', done: '読了' };
  const ownershipLabels = { owned: '保有: 有り', unowned: '保有: 無し' };

  bookList.innerHTML = filtered.map(book => {
    const ownership = book.ownership || 'owned';
    const metaItems = [`著者: ${escapeHtml(book.author || '不明')}`];
    if (book.publisher) metaItems.push(`出版社: ${escapeHtml(book.publisher)}`);
    if (book.purchaseDate) metaItems.push(`購入日: ${escapeHtml(book.purchaseDate)}`);
    if (book.purchasePrice !== null && book.purchasePrice !== undefined && book.purchasePrice !== '') {
      metaItems.push(`価格: ¥${Number(book.purchasePrice).toLocaleString()}`);
    }
    if (book.isbn) metaItems.push(`ISBN: ${escapeHtml(book.isbn)}`);

    return `
      <div class="book-item ${ownership === 'unowned' ? 'is-unowned' : ''}">
        <div class="book-info">
          <div class="badge-row">
            <span class="badge status-${book.status}">${statusLabels[book.status]}</span>
            <span class="badge ownership-${ownership}">${ownershipLabels[ownership]}</span>
          </div>
          <strong class="book-title">${escapeHtml(book.title)}</strong>
          <div class="book-meta">${metaItems.join(' | ')}</div>
          ${book.memo ? `<p class="book-memo">${escapeHtml(book.memo)}</p>` : ''}
        </div>
        <div class="book-actions">
          <select onchange="changeStatus('${book.id}', this.value)" class="status-select" aria-label="読書ステータス">
            <option value="unread" ${book.status === 'unread' ? 'selected' : ''}>未読</option>
            <option value="reading" ${book.status === 'reading' ? 'selected' : ''}>読書中</option>
            <option value="done" ${book.status === 'done' ? 'selected' : ''}>読了</option>
          </select>
          <select onchange="changeOwnership('${book.id}', this.value)" class="status-select" aria-label="保有ステータス">
            <option value="owned" ${ownership === 'owned' ? 'selected' : ''}>保有: 有り</option>
            <option value="unowned" ${ownership === 'unowned' ? 'selected' : ''}>保有: 無し</option>
          </select>
          <button class="danger" onclick="deleteBook('${book.id}')">削除</button>
        </div>
      </div>
    `;
  }).join('');
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

searchInput.oninput = renderBooks;
filterStatus.onchange = renderBooks;
filterOwnership.onchange = renderBooks;