// Quill v2 에디터 초기화 (글쓰기 / 글수정 공용)
function initBoardEditor(options) {
    const { formName, editorSelector, hiddenInputId, initialContent } = options;

    const toolbarOptions = [
        [{ header: [1, 2, 3, false] }],
        ['bold', 'italic', 'underline', 'strike'],
        [{ color: [] }, { background: [] }],
        [{ list: 'ordered' }, { list: 'bullet' }],
        [{ align: [] }],
        ['blockquote', 'code-block'],
        ['link', 'image'],
        ['clean']
    ];

    const allowedFormats = [
        'header',
        'bold', 'italic', 'underline', 'strike',
        'color', 'background',
        'list', 'align',
        'blockquote', 'code-block',
        'link', 'image'
    ];

    const quill = new Quill(editorSelector, {
        theme: 'snow',
        placeholder: '내용을 입력하세요',
        formats: allowedFormats,
        modules: {
            toolbar: {
                container: toolbarOptions,
                handlers: {
                    image: async function () {
                        const rawUrl = prompt('외부 이미지 또는 GIF 링크를 입력하세요 (Imgur, Tenor 등 / https://...)');
                        if (!rawUrl || !rawUrl.trim()) return;

                        try {
                            const res = await fetch('/board/resolve-media', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ url: rawUrl.trim() })
                            });
                            const data = await res.json();
                            if (!res.ok || !data.url) {
                                alert(data.error || '올바른 이미지/GIF 링크(http/https)를 입력해 주세요.');
                                return;
                            }
                            const range = quill.getSelection(true);
                            const insertAt = range ? range.index : quill.getLength();
                            quill.insertEmbed(insertAt, 'image', data.url, 'user');
                            quill.setSelection(insertAt + 1, 'silent');
                        } catch (err) {
                            alert('링크를 확인하는 중 오류가 발생했습니다.');
                        }
                    }
                }
            }
        }
    });

    // Base64 이미지 붙여넣기/드롭 방지 (DB TEXT 용량 보호, 내장 이모티콘 경로는 허용)
    quill.clipboard.addMatcher('IMG', (node, delta) => {
        const src = node.getAttribute('src') || '';
        if (!/^https?:\/\//i.test(src) && !src.startsWith('/images/emoticons/')) {
            alert('로컬 이미지 직접 첨부는 지원하지 않습니다. 상단 이미지 버튼으로 외부 URL(Imgur, Tenor 등)을 넣어주세요.');
            return new (Quill.import('delta'))();
        }
        return delta;
    });

    // 게시글 에디터 이모티콘 삽입 버튼 연결
    const emoBtn = document.getElementById('btn-editor-emoticon');
    const emoPanel = document.getElementById('editor-emoticon-picker');
    if (emoBtn && emoPanel && typeof EmoticonPicker !== 'undefined') {
        emoBtn.addEventListener('click', async () => {
            const willOpen = emoPanel.hidden;
            emoPanel.hidden = !willOpen;
            if (willOpen) {
                await EmoticonPicker.mount(emoPanel, (item) => {
                    const range = quill.getSelection(true);
                    const insertAt = range ? range.index : quill.getLength();
                    quill.insertEmbed(insertAt, 'image', item.url, 'user');
                    quill.setSelection(insertAt + 1, 'silent');
                    emoPanel.hidden = true;
                });
            }
        });
    }

    // 기존 글 불러오기 (Delta JSON 또는 구버전 일반 텍스트 모두 지원)
    if (typeof initialContent === 'string' && initialContent.length > 0) {
        let loaded = false;
        try {
            const parsed = JSON.parse(initialContent);
            if (parsed && Array.isArray(parsed.ops)) {
                quill.setContents(parsed);
                loaded = true;
            }
        } catch {
            // 일반 텍스트 게시글
        }
        if (!loaded) {
            quill.setText(initialContent);
        }
    }

    const form = document.forms[formName];
    const hiddenInput = document.getElementById(hiddenInputId);

    if (form && hiddenInput) {
        form.addEventListener('submit', (e) => {
            const delta = quill.getContents();
            const hasText = quill.getText().trim().length > 0;
            const hasEmbed = delta.ops.some((op) => typeof op.insert === 'object' && op.insert !== null);

            if (!hasText && !hasEmbed) {
                e.preventDefault();
                alert('내용을 입력하세요.');
                quill.focus();
                return;
            }

            hiddenInput.value = JSON.stringify(delta);
        });

        form.addEventListener('reset', () => {
            setTimeout(() => {
                quill.setText('');
            }, 0);
        });
    }

    return quill;
}
