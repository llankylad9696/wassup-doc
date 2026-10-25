# Player component (@remotion/player)

- URL: https://www.remotion.dev/docs/player/player
- Fetched: 2026-10-25
- Ecosystem: remotion

## Digest

Documentation page titled “Player component (@remotion/player)”; section headings below identify the documented subjects. The digest records page identity and structure; the official source has the detailed instructions, options, and examples.

## Page structure

# <Player>
## API ​
### component or lazyComponent ​
### durationInFrames ​
### fps ​
### compositionWidth ​
### compositionHeight ​
### inputProps ​
### loop? ​
### autoPlay? ​
### controls? ​
### showVolumeControls? ​
### allowFullscreen? ​
### clickToPlay? ​
### doubleClickToFullscreen? ​
### spaceKeyToPlayOrPause? ​
### moveToBeginningWhenEnded? v 3.1.3 ​
### style? ​
### className? v 3.1.3 ​
### initialFrame? v 3.1.14 ​
### numberOfSharedAudioTags? v 2.3.1 ​
### sampleRate? v 4.0.470 ​
### playbackRate? ​
### preservePitch? v 4.0.538 ​
### errorFallback? ​
### renderLoading? ​
### renderPoster? v 3.2.14 ​
### showPosterWhenUnplayed? v 3.2.14 ​
### showPosterWhenPaused? v 3.2.14 ​
### showPosterWhenEnded? v 3.2.14 ​
### showPosterWhenBuffering? v 4.0.111 ​
### showPosterWhenBufferingAndPaused? v 4.0.290 ​
### inFrame? v 3.2.15 ​
### outFrame? v 3.2.15 ​
### initiallyShowControls? v 3.2.24 ​
### initiallyMuted? v 3.3.81 ​
### renderPlayPauseButton? v 3.2.32 ​
### renderFullscreenButton? v 3.2.32 ​
### renderMuteButton? v 4.0.188 ​
### renderVolumeSlider v 4.0.188 ​
### renderCustomControls? v 4.0.418 ​
### alwaysShowControls? v 3.3.55 ​
### hideControlsWhenPointerDoesntMove? v 4.0.124 ​
### showPlaybackRateControl? v 3.3.98 ​
### posterFillMode v 4.0.78 ​
### defaultPremountInSeconds? v 4.0.535 ​
### bufferStateDelayInMilliseconds v 4.0.111 ​
### overflowVisible v 4.0.173 ​
### browserMediaControlsBehavior v 4.0.221 ​
### overrideInternalClassName? v 4.0.233 ​
### logLevel? v 4.0.250 ​
### noSuspense v 4.0.271 ​
### acknowledgeRemotionLicense? v 4.0.253 ​
### volumePersistenceKey? v 4.0.305 ​
### initialVolume? v 4.0.453 ​
### _experimentalKeepAudioContextAlive? v 4.0.508 ​
## PlayerRef ​
### pause() ​
### pauseAndReturnToPlayStart() v 4.0.67 ​
### play() ​
### toggle() ​
### getCurrentFrame() ​
### isPlaying() v 2.5.7 ​
### getContainerNode() v 2.4.2 ​
### mute() ​
### unmute() ​
### getVolume() ​
### setVolume() ​
#### Arguments ​
### isMuted() ​
### seekTo() ​
#### Arguments ​
### isFullscreen() ​
### requestFullscreen() ​
### exitFullscreen() ​
### getScale() v 3.2.24 ​
### addEventListener() ​
### removeEventListener() ​
## Events ​
### seeked ​
### ended ​
### play ​
### ratechange ​
### scalechange v 3.3.86 ​
### volumechange v 3.3.86 ​
### pause ​
### timeupdate ​
### frameupdate v 3.2.27 ​
### fullscreenchange v 3.2.0 ​
### mutechange v 3.3.98 ​
### error ​
### waiting v 4.0.111 ​
### resume v 4.0.111 ​
## Handling errors ​
## Compatibility ​
## See also ​
