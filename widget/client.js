let socket = null;
let reconnectTimer = null;
let animationFrameId = null;

// Track state variables
let isTrackActive = false;
let currentTitle = "";
let currentArtist = "";
let trackDuration = 0;
let trackPosition = 0;
let lastUpdatedTime = 0;
let isPlayingState = false;

// DOM Elements
const musicCard = document.getElementById('music-card');
const cardContent = document.querySelector('.card-content');
const coverWrapper = document.querySelector('.cover-wrapper');
const coverArt = document.getElementById('cover-art');
const trackTitle = document.getElementById('track-title');
const trackArtist = document.getElementById('track-artist');
const progressBarFill = document.getElementById('progress-bar-fill');
const currentTimeEl = document.getElementById('current-time');
const totalTimeEl = document.getElementById('total-time');

function connect() {
    console.log("Connecting to WebSocket server...");
    socket = new WebSocket("ws://localhost:9000");

    socket.onopen = () => {
        console.log("WebSocket connected!");
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
    };

    socket.onmessage = (event) => {
        const state = JSON.parse(event.data);
        handleStateUpdate(state);
    };

    socket.onclose = () => {
        console.log("WebSocket disconnected. Retrying in 3 seconds...");
        handleStateUpdate({ active: false });
        if (!reconnectTimer) {
            reconnectTimer = setTimeout(connect, 3000);
        }
    };

    socket.onerror = (error) => {
        console.error("WebSocket error:", error);
    };
}

function formatTime(seconds) {
    if (isNaN(seconds) || seconds < 0) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function updateProgress() {
    if (!isTrackActive || trackDuration <= 0) {
        progressBarFill.style.width = "0%";
        currentTimeEl.innerText = "0:00";
        return;
    }

    let currentPos = trackPosition;
    if (isPlayingState && lastUpdatedTime > 0) {
        const elapsed = (Date.now() - lastUpdatedTime) / 1000;
        currentPos = Math.min(trackPosition + elapsed, trackDuration);
    }

    // Update progress percentage
    const percent = (currentPos / trackDuration) * 100;
    progressBarFill.style.setProperty('width', `${percent}%`);
    
    // Update text stamps
    currentTimeEl.innerText = formatTime(currentPos);
    totalTimeEl.innerText = formatTime(trackDuration);

    // Keep looping
    animationFrameId = requestAnimationFrame(updateProgress);
}

function handleStateUpdate(state) {
    if (!state.active) {
        isTrackActive = false;
        musicCard.classList.add('inactive');
        cancelAnimationFrame(animationFrameId);
        return;
    }

    isTrackActive = true;
    musicCard.classList.remove('inactive');

    // Update play/pause visual class
    if (state.isPlaying) {
        musicCard.classList.remove('paused');
    } else {
        musicCard.classList.add('paused');
    }

    // Capture timeline position updates
    trackDuration = state.duration || 0;
    trackPosition = state.position || 0;
    lastUpdatedTime = state.lastUpdated || 0;
    isPlayingState = state.isPlaying;

    // Check if the track (title or artist) changed
    if (state.title !== currentTitle || state.artist !== currentArtist) {
        currentTitle = state.title;
        currentArtist = state.artist;

        // Trigger swap transition
        cardContent.classList.add('changing');
        
        setTimeout(() => {
            // Update Text with marquee check
            applyMarquee(trackTitle, state.title);
            applyMarquee(trackArtist, state.artist);

            // Update cover art
            if (state.coverUrl) {
                coverWrapper.classList.remove('no-cover');
                coverWrapper.style.background = '';
                coverArt.src = state.coverUrl;
                updateGlowColor(state.coverUrl);
            } else {
                coverWrapper.classList.add('no-cover');
                
                // Generate unique colorful gradient based on track info (artist + title)
                const seed = (state.title || "") + (state.artist || "");
                const gradient = getGradientForText(seed);
                coverWrapper.style.background = gradient;
                
                // Set clean transparent music note SVG
                coverArt.src = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MCIgaGVpZ2h0PSI4MCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9InJnYmEoMjU1LDI1NSwyNTUsMC43KSIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik05IDE4VjVsMTItMnYxMyI+PC9wYXRoPjxjaXJjbGUgY3g9IjYiIGN5PSIxOCIgcj0iMyI+PC9jaXJjbGU+PGNpcmNsZSBjeD0iMTgiIGN5PSIxNiIgcj0iMyI+PC9jaXJjbGU+PC9zdmc+";
                
                // Tint background glow to match the primary gradient color
                const hash = getHash(seed);
                const h = Math.abs(hash % 360);
                document.documentElement.style.setProperty('--glow-color', `hsla(${h}, 70%, 45%, 0.45)`);
            }

            cardContent.classList.remove('changing');
            cardContent.classList.add('new-song');
            
            setTimeout(() => {
                cardContent.classList.remove('new-song');
            }, 400);
            
        }, 300);
    }

    // Restart timeline animation if it's not already running
    cancelAnimationFrame(animationFrameId);
    if (isPlayingState) {
        animationFrameId = requestAnimationFrame(updateProgress);
    } else {
        updateProgress(); // Run once to update static paused position
    }
}

function applyMarquee(element, text) {
    element.classList.remove('marquee');
    element.style.transform = '';
    element.innerHTML = text;
    
    const container = element.parentElement;
    if (element.scrollWidth > container.offsetWidth) {
        // Double the text for a seamless infinite loop
        element.innerHTML = `<span style="padding-right: 50px;">${text}</span><span style="padding-right: 50px;">${text}</span>`;
        element.classList.add('marquee');
    }
}

function updateGlowColor(imgSrc) {
    if (!imgSrc || imgSrc.startsWith('data:image/svg')) {
        document.documentElement.style.setProperty('--glow-color', 'rgba(81, 129, 184, 0.4)'); // Default VK blue glow
        return;
    }

    const img = new Image();
    img.onload = function() {
        const canvas = document.createElement('canvas');
        canvas.width = 10;
        canvas.height = 10;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 10, 10);
        
        try {
            const imgData = ctx.getImageData(0, 0, 10, 10).data;
            let r = 0, g = 0, b = 0, count = 0;
            
            for (let i = 0; i < imgData.length; i += 4) {
                const brightness = (imgData[i] + imgData[i+1] + imgData[i+2]) / 3;
                // Exclude extreme darks and lights to extract core colors
                if (brightness > 25 && brightness < 230) {
                    r += imgData[i];
                    g += imgData[i+1];
                    b += imgData[i+2];
                    count++;
                }
            }
            
            if (count === 0) {
                for (let i = 0; i < imgData.length; i += 4) {
                    r += imgData[i];
                    g += imgData[i+1];
                    b += imgData[i+2];
                    count++;
                }
            }
            
            r = Math.round(r / count);
            g = Math.round(g / count);
            b = Math.round(b / count);
            
            // Set the CSS glow variable matching the cover art colors
            document.documentElement.style.setProperty('--glow-color', `rgba(${r}, ${g}, ${b}, 0.55)`);
        } catch (e) {
            // Fallback in case of CORS or other image load issues
            document.documentElement.style.setProperty('--glow-color', 'rgba(81, 129, 184, 0.4)');
        }
    };
    img.src = imgSrc;
}

function getHash(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = text.charCodeAt(i) + ((hash << 5) - hash);
    }
    return hash;
}

function getGradientForText(text) {
    const hash = getHash(text);
    const h1 = Math.abs(hash % 360);
    const h2 = (h1 + 40) % 360;
    return `linear-gradient(135deg, hsl(${h1}, 65%, 45%) 0%, hsl(${h2}, 70%, 35%) 100%)`;
}

// Initialize connection
connect();
