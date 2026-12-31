(() => {
    const MAX_FILE_SIZE = 12 * 1024 * 1024; // 12 MB
    const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const ALLOWED_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);

    const fileInput = document.getElementById('file-input');
    const dropzone = document.getElementById('dropzone');
    const browseBtn = document.getElementById('browse-btn');
    const previewContainer = document.getElementById('preview-container');
    const imagePreview = document.getElementById('image-preview');
    const fileNameEl = document.getElementById('file-name');
    const fileSizeEl = document.getElementById('file-size');
    const replaceBtn = document.getElementById('replace-btn');
    const removeBtn = document.getElementById('remove-btn');
    const identifyBtn = document.getElementById('identify-btn');
    const errorAlert = document.getElementById('error-alert');
    const errorMessage = document.getElementById('error-message');
    const loadingPanel = document.getElementById('loading-panel');
    const loadingStatus = document.getElementById('loading-status');
    const progressBar = document.getElementById('progress-bar');

    const resultsSection = document.getElementById('results-section');
    const resultHeading = document.getElementById('result-heading');
    const resultImage = document.getElementById('result-image');
    const resultImageMeta = document.getElementById('result-image-meta');
    const charactersContainer = document.getElementById('characters-container');
    const copyResultsBtn = document.getElementById('copy-results-btn');
    const identifyAnotherBtn = document.getElementById('identify-another-btn');
    const uploadAnotherBtn = document.getElementById('upload-another-btn');

    const themeToggle = document.getElementById('theme-toggle');
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const navLinks = document.getElementById('nav-links');
    const toastContainer = document.getElementById('toast-container');

    let selectedFile = null;
    let previewDataUrl = '';
    let lastResultData = null;
    let progressTimer = null;

    // Theme Initialization
    const savedTheme = localStorage.getItem('cartoon_ai_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', savedTheme);

    themeToggle.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        const next = current === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('cartoon_ai_theme', next);
    });

    // Mobile Menu Toggle
    mobileMenuBtn.addEventListener('click', () => {
        const isOpen = navLinks.classList.toggle('open');
        mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
    });

    navLinks.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => {
            navLinks.classList.remove('open');
            mobileMenuBtn.setAttribute('aria-expanded', 'false');
        });
    });

    // Toast Helper
    function showToast(message, type = 'success') {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        toastContainer.appendChild(toast);
        setTimeout(() => {
            toast.remove();
        }, 3200);
    }

    function showError(msg) {
        errorMessage.textContent = msg;
        errorAlert.classList.remove('hidden');
    }

    function clearError() {
        errorMessage.textContent = '';
        errorAlert.classList.add('hidden');
    }

    function formatBytes(bytes) {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    function validateFile(file) {
        if (!file) return 'Please select an image file.';
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        if (!ALLOWED_TYPES.has(file.type) && !ALLOWED_EXTS.has(ext)) {
            return 'Unsupported file format. Please upload a JPG, JPEG, PNG, or WEBP image.';
        }
        if (file.size > MAX_FILE_SIZE) {
            return 'File size exceeds 12 MB. Please choose a smaller image.';
        }
        if (file.size === 0) {
            return 'The selected file appears to be empty.';
        }
        return null;
    }

    function handleFileSelection(file) {
        clearError();
        const validationError = validateFile(file);
        if (validationError) {
            showError(validationError);
            showToast(validationError, 'error');
            return;
        }

        selectedFile = file;
        const reader = new FileReader();
        reader.onload = (e) => {
            previewDataUrl = e.target.result;
            imagePreview.src = previewDataUrl;
            fileNameEl.textContent = file.name;
            fileSizeEl.textContent = formatBytes(file.size);
            dropzone.classList.add('hidden');
            previewContainer.classList.remove('hidden');
            identifyBtn.disabled = false;
        };
        reader.onerror = () => {
            showError('Could not read the selected image file.');
        };
        reader.readAsDataURL(file);
    }

    function resetUploadState(scrollToHome = false) {
        selectedFile = null;
        previewDataUrl = '';
        fileInput.value = '';
        imagePreview.src = '';
        previewContainer.classList.add('hidden');
        dropzone.classList.remove('hidden');
        identifyBtn.disabled = true;
        clearError();
        stopProgressAnimation();
        if (scrollToHome) {
            resultsSection.classList.add('hidden');
            document.getElementById('home').scrollIntoView({ behavior: 'smooth' });
        }
    }

    // Dropzone & File Input Events
    browseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        fileInput.click();
    });

    dropzone.addEventListener('click', () => {
        fileInput.click();
    });

    dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInput.click();
        }
    });

    fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
            handleFileSelection(e.target.files[0]);
        }
    });

    ['dragenter', 'dragover'].forEach((eventName) => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.add('drag-over');
        });
    });

    ['dragleave', 'drop'].forEach((eventName) => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.remove('drag-over');
        });
    });

    dropzone.addEventListener('drop', (e) => {
        const files = e.dataTransfer?.files;
        if (files && files[0]) {
            handleFileSelection(files[0]);
        }
    });

    replaceBtn.addEventListener('click', () => fileInput.click());
    removeBtn.addEventListener('click', () => resetUploadState(false));

    // Progress Bar Animation
    function startProgressAnimation() {
        loadingPanel.classList.remove('hidden');
        progressBar.style.width = '12%';
        loadingStatus.textContent = 'Validating and optimizing image...';

        const stages = [
            { pct: '38%', text: 'Sending image to Gemini Vision AI...' },
            { pct: '68%', text: 'Analyzing character features & series...' },
            { pct: '88%', text: 'Compiling character profile...' },
        ];
        let step = 0;

        progressTimer = setInterval(() => {
            if (step < stages.length) {
                progressBar.style.width = stages[step].pct;
                loadingStatus.textContent = stages[step].text;
                step += 1;
            }
        }, 1200);
    }

    function stopProgressAnimation() {
        if (progressTimer) {
            clearInterval(progressTimer);
            progressTimer = null;
        }
        loadingPanel.classList.add('hidden');
        progressBar.style.width = '0%';
    }

    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str ?? '';
        return div.innerHTML;
    }

    function renderResults(data) {
        lastResultData = data;
        resultImage.src = previewDataUrl;

        if (data.image_info) {
            resultImageMeta.textContent = `Processed: ${data.image_info.width}×${data.image_info.height}px • ${data.image_info.format} • Metadata stripped`;
        } else {
            resultImageMeta.textContent = '';
        }

        charactersContainer.innerHTML = '';

        if (!data.identified || !data.characters || data.characters.length === 0) {
            resultHeading.textContent = 'Character Not Identified';
            copyResultsBtn.classList.add('hidden');

            const card = document.createElement('div');
            card.className = 'unidentified-card';
            card.innerHTML = `
                <h3>Character not identified</h3>
                <p>We could not confidently identify a cartoon or animated character in this image. Try uploading a clearer, front-facing screenshot of the character.</p>
            `;
            charactersContainer.appendChild(card);
        } else {
            const count = data.characters.length;
            resultHeading.textContent = count > 1 ? `${count} Characters Identified` : 'Character Identified';
            copyResultsBtn.classList.remove('hidden');

            data.characters.forEach((char) => {
                const factsHtml = (char.facts && char.facts.length > 0)
                    ? `<ul class="facts-list">${char.facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>`
                    : '<p class="detail-text">No additional trivia available.</p>';

                const card = document.createElement('article');
                card.className = 'character-card';
                card.innerHTML = `
                    <div class="character-header">
                        <div>
                            <h3 class="character-name">${escapeHtml(char.name)}</h3>
                            <div class="series-badges">
                                <span class="badge">${escapeHtml(char.series)}</span>
                                ${char.media_title && char.media_title !== char.series ? `<span class="badge">${escapeHtml(char.media_title)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="detail-grid">
                        <div class="detail-box full-width">
                            <div class="detail-label">Description</div>
                            <p class="detail-text">${escapeHtml(char.description)}</p>
                        </div>
                        <div class="detail-box">
                            <div class="detail-label">Personality</div>
                            <p class="detail-text">${escapeHtml(char.personality)}</p>
                        </div>
                        <div class="detail-box">
                            <div class="detail-label">Special Abilities</div>
                            <p class="detail-text">${escapeHtml(char.abilities)}</p>
                        </div>
                        <div class="detail-box full-width">
                            <div class="detail-label">Appearance</div>
                            <p class="detail-text">${escapeHtml(char.appearance)}</p>
                        </div>
                        <div class="detail-box full-width">
                            <div class="detail-label">Interesting Facts</div>
                            ${factsHtml}
                        </div>
                    </div>
                `;
                charactersContainer.appendChild(card);
            });
        }

        resultsSection.classList.remove('hidden');
        resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    // Identify Character Submit
    identifyBtn.addEventListener('click', async () => {
        if (!selectedFile) return;

        clearError();
        identifyBtn.disabled = true;
        startProgressAnimation();

        const formData = new FormData();
        formData.append('image', selectedFile);

        try {
            const response = await fetch('/identify', {
                method: 'POST',
                body: formData,
            });
            const data = await response.json();

            if (!response.ok || !data.success) {
                const msg = data.error || 'Failed to identify the character. Please try again.';
                showError(msg);
                showToast(msg, 'error');
                identifyBtn.disabled = false;
                stopProgressAnimation();
                return;
            }

            progressBar.style.width = '100%';
            loadingStatus.textContent = 'Done!';
            setTimeout(() => {
                stopProgressAnimation();
                identifyBtn.disabled = false;
                renderResults(data);
                if (data.identified) {
                    showToast('Cartoon character identified!', 'success');
                } else {
                    showToast('Character not identified.', 'error');
                }
            }, 250);
        } catch (_err) {
            stopProgressAnimation();
            identifyBtn.disabled = false;
            const msg = 'Network error while connecting to the server. Please try again.';
            showError(msg);
            showToast(msg, 'error');
        }
    });

    // Copy Results
    copyResultsBtn.addEventListener('click', async () => {
        if (!lastResultData || !lastResultData.characters || lastResultData.characters.length === 0) {
            return;
        }
        const text = lastResultData.characters
            .map((c) => {
                const facts = (c.facts || []).map((f) => `  - ${f}`).join('\n');
                return [
                    `Character: ${c.name}`,
                    `Series: ${c.series}`,
                    `Title: ${c.media_title}`,
                    `Description: ${c.description}`,
                    `Personality: ${c.personality}`,
                    `Special Abilities: ${c.abilities}`,
                    `Appearance: ${c.appearance}`,
                    `Interesting Facts:\n${facts}`,
                ].join('\n');
            })
            .join('\n\n---\n\n');

        try {
            await navigator.clipboard.writeText(text);
            showToast('Results copied to clipboard!', 'success');
        } catch (_err) {
            showToast('Unable to copy to clipboard.', 'error');
        }
    });

    identifyAnotherBtn.addEventListener('click', () => resetUploadState(true));
    uploadAnotherBtn.addEventListener('click', () => {
        resetUploadState(true);
        setTimeout(() => fileInput.click(), 300);
    });
})();
