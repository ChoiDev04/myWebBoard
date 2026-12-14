// 기본 이모티콘 선택기 공용 모듈 (댓글, 답글, 게시글 에디터 공용)
const EmoticonPicker = (() => {
    let cachedDataPromise = null;

    function load() {
        if (!cachedDataPromise) {
            cachedDataPromise = fetch('/images/emoticons/emoticons.json')
                .then((res) => {
                    if (!res.ok) throw new Error('이모티콘 목록을 불러오지 못했습니다.');
                    return res.json();
                })
                .catch((err) => {
                    cachedDataPromise = null;
                    throw err;
                });
        }
        return cachedDataPromise;
    }

    async function mount(containerEl, onSelect) {
        if (containerEl.dataset.mounted === 'true') return;

        containerEl.innerHTML = '<div class="emo-loading">이모티콘 불러오는 중...</div>';

        let data;
        try {
            data = await load();
        } catch (err) {
            containerEl.innerHTML = '<div class="emo-loading">이모티콘을 불러오지 못했습니다.</div>';
            return;
        }

        const categories = data.categories || [];
        if (categories.length === 0) {
            containerEl.innerHTML = '<div class="emo-loading">등록된 이모티콘이 없습니다.</div>';
            return;
        }

        const tabsEl = document.createElement('div');
        tabsEl.className = 'emo-tabs';

        const gridEl = document.createElement('div');
        gridEl.className = 'emo-grid';

        function renderCategory(catIndex) {
            tabsEl.querySelectorAll('.emo-tab').forEach((btn, i) => {
                btn.classList.toggle('active', i === catIndex);
            });

            gridEl.innerHTML = '';
            const items = categories[catIndex].items || [];
            for (const item of items) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'emo-item';
                btn.title = item.label;

                const img = document.createElement('img');
                img.src = item.url;
                img.alt = item.label;
                img.loading = 'lazy';

                btn.appendChild(img);
                btn.addEventListener('click', () => onSelect(item));
                gridEl.appendChild(btn);
            }
        }

        categories.forEach((cat, idx) => {
            const tabBtn = document.createElement('button');
            tabBtn.type = 'button';
            tabBtn.className = 'emo-tab';
            tabBtn.textContent = `${cat.name} (${cat.items.length})`;
            tabBtn.addEventListener('click', () => renderCategory(idx));
            tabsEl.appendChild(tabBtn);
        });

        containerEl.innerHTML = '';
        containerEl.appendChild(tabsEl);
        containerEl.appendChild(gridEl);
        containerEl.dataset.mounted = 'true';

        renderCategory(0);
    }

    return { load, mount };
})();
