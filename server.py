import asyncio
import base64
import json
import traceback
import time
from datetime import datetime
import websockets
from winsdk.system import Array
from winsdk.windows.media.control import (
    GlobalSystemMediaTransportControlsSessionManager as MediaManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus
)
from winsdk.windows.storage.streams import DataReader

# Active connections to the overlay widget
connected_clients = set()

# Cache for the previous track to detect stale cover art
previous_track_cover_url = ""
previous_track_album = ""
last_confirmed_title = ""
last_confirmed_artist = ""

# Cache for the currently playing track metadata
state_cache = {
    "active": False,
    "title": "",
    "artist": "",
    "album": "",
    "isPlaying": False,
    "position": 0.0,
    "duration": 0.0,
    "lastUpdated": 0.0,
    "coverUrl": ""
}

# Image cache to prevent re-reading and re-encoding the cover art on every poll
cover_cache = {
    "key": ("", ""), # (title, artist)
    "url": ""
}

async def get_cover_art_base64(session, title, artist, album):
    """
    Reads the thumbnail stream from the media session and converts it to a base64 Data URL.
    Uses caching to avoid processing the same image repeatedly, unless the image matches 
    the previous track's cover (suggesting it might be a stale image before Chrome updates it).
    """
    global cover_cache, previous_track_cover_url, previous_track_album
    global last_confirmed_title, last_confirmed_artist
    
    cache_key = (title, artist)
    
    # Detect a new track change to set the previous track's cover art.
    # By checking against last_confirmed_title/artist, we run this exactly once per track change,
    # preventing split metadata updates from overwriting the previous cover URL with the current one.
    if title != last_confirmed_title or artist != last_confirmed_artist:
        if cover_cache["url"]:
            previous_track_cover_url = cover_cache["url"]
        previous_track_album = album or ""
        last_confirmed_title = title
        last_confirmed_artist = artist
    
    # We can use the cache if:
    # 1. We have cached cover art for this track
    # AND (either the cover art is different from the previous track, OR they share the same album)
    if cover_cache["key"] == cache_key and cover_cache["url"]:
        is_same_album = (album == previous_track_album and album != "")
        if cover_cache["url"] != previous_track_cover_url or is_same_album:
            return cover_cache["url"]
        
    try:
        props = await session.try_get_media_properties_async()
        if not props or not props.thumbnail:
            return ""
            
        stream = await props.thumbnail.open_read_async()
        size = stream.size
        if size == 0:
            return ""
            
        reader = DataReader(stream.get_input_stream_at(0))
        await reader.load_async(size)
        
        buffer = Array('B', size)
        reader.read_bytes(buffer)
        byte_data = bytes(buffer)
        
        content_type = stream.content_type or "image/png"
        base64_str = base64.b64encode(byte_data).decode('utf-8')
        cover_url = f"data:{content_type};base64,{base64_str}"
        
        # If the newly read cover URL is identical to the previous track's cover URL,
        # and we are not on the same album, we treat it as stale (Chrome hasn't updated it yet).
        # We return "" but we do NOT cache it permanently, so we will poll again.
        is_same_album = (album == previous_track_album and album != "")
        if cover_url == previous_track_cover_url and not is_same_album:
            return ""
            
        # Save to cache
        cover_cache["key"] = cache_key
        cover_cache["url"] = cover_url
        return cover_url
        
    except Exception as e:
        print(f"[Cover Art Error] Failed to read thumbnail: {e}")
        return ""

async def fetch_media_state(manager):
    """
    Polls the active Windows media session and retrieves the current track status.
    """
    global state_cache
    
    session = manager.get_current_session()
    if not session:
        return {"active": False}
        
    try:
        # Get basic track properties (title, artist, album)
        props = await session.try_get_media_properties_async()
        if not props:
            return {"active": False}
            
        title = props.title or "Unknown Title"
        artist = props.artist or "Unknown Artist"
        album = props.album_title or ""
        
        # Get playback status (Playing, Paused, etc.)
        playback_info = session.get_playback_info()
        is_playing = False
        if playback_info:
            is_playing = playback_info.playback_status == PlaybackStatus.PLAYING
            
        # Get timeline properties (position, duration, last updated time)
        position = 0.0
        duration = 0.0
        last_updated_ms = 0.0
        
        try:
            timeline = session.get_timeline_properties()
            if timeline:
                position = timeline.position.total_seconds()
                duration = timeline.max_seek_time.total_seconds()
                # last_updated_time is datetime.datetime (UTC-aware or local with offset)
                if timeline.last_updated_time:
                    last_updated_ms = timeline.last_updated_time.timestamp() * 1000
        except Exception as e:
            # Timeline properties are sometimes not supported by all players
            pass
            
        # Get cover art URL
        cover_url = await get_cover_art_base64(session, title, artist, album)
        
        return {
            "active": True,
            "title": title,
            "artist": artist,
            "album": album,
            "isPlaying": is_playing,
            "position": position,
            "duration": duration,
            "lastUpdated": last_updated_ms,
            "coverUrl": cover_url,
            "appId": session.source_app_user_model_id or ""
        }
        
    except Exception as e:
        print(f"[Fetch Error] Failed to fetch session properties: {e}")
        return {"active": False}

async def update_loop(manager):
    """
    Continually polls the media manager and broadcasts changes to connected clients.
    """
    global state_cache
    print("SMTC polling loop started...")
    
    while True:
        try:
            new_state = await fetch_media_state(manager)
            
            # Detect changes. We broadcast if:
            # 1. Activation state changed (active/inactive)
            # 2. Track changed (title or artist)
            # 3. Playback state changed (playing/paused)
            # 4. Cover art changed (crucial for delayed cover updates)
            # 5. Significant timeline jump (position changed by more than 2 seconds, indicating seeking)
            state_changed = False
            
            if new_state["active"] != state_cache["active"]:
                state_changed = True
            elif new_state["active"]:
                pos_diff = abs(new_state["position"] - state_cache["position"])
                    
                # Check for updates to broadcast
                if (new_state["title"] != state_cache["title"] or
                    new_state["artist"] != state_cache["artist"] or
                    new_state["isPlaying"] != state_cache["isPlaying"] or
                    new_state["coverUrl"] != state_cache["coverUrl"] or
                    pos_diff > 2.0 or # User skipped ahead/back
                    new_state["duration"] != state_cache["duration"]):
                    state_changed = True
                    
            if state_changed:
                state_cache = new_state
                # Broadcast new state to all clients
                if connected_clients:
                    message = json.dumps(state_cache)
                    # Create a copy of the clients set to avoid modification during iteration
                    await asyncio.gather(
                        *[client.send(message) for client in list(connected_clients)],
                        return_exceptions=True
                    )
                    
        except Exception as e:
            print(f"[Loop Error] Error in update loop: {e}")
            traceback.print_exc()
            
        await asyncio.sleep(0.5)

async def ws_handler(websocket):
    """
    Handles incoming WebSocket connections from the OBS widget.
    """
    connected_clients.add(websocket)
    print(f"Widget client connected. Total clients: {len(connected_clients)}")
    
    # Send the current cached state immediately upon connection
    try:
        await websocket.send(json.dumps(state_cache))
        # Keep connection open by listening for any closing events
        async for _ in websocket:
            pass
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        connected_clients.remove(websocket)
        print(f"Widget client disconnected. Total clients: {len(connected_clients)}")

async def main():
    print("Initializing Windows Media Session Manager...")
    try:
        manager = await MediaManager.request_async()
    except Exception as e:
        print(f"CRITICAL ERROR: Failed to initialize MediaManager: {e}")
        print("Make sure you are running Windows 10/11.")
        return
        
    print("Starting WebSocket Server on ws://localhost:9000...")
    try:
        async with websockets.serve(ws_handler, "localhost", 9000):
            # Run the update loop in parallel
            await update_loop(manager)
    except Exception as e:
        print(f"CRITICAL ERROR: Failed to run server: {e}")

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nServer stopped by user.")
