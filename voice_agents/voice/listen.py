"""Speech-to-text: which provider hears the caller (config.STT_PROVIDER).

ElevenLabs Scribe realtime when ELEVENLABS_API_KEY is set, else Gemini's live transcription
with GEMINI_API_KEY (the brain's key), else Soniox (the original setup, VOICE_STT=soniox).
Only Soniox gets the per-area street hints mid-call (keywords.StreetHintSTT); the other two
get the fixed disaster terms and places from voice/keywords.json once, at the start of the call.
"""
from . import config, keywords

# BCP-47 codes for Gemini's language detection; the call can switch language at any turn.
GEMINI_LANGS = {"el": "el-GR", "tr": "tr-TR", "en": "en-US", "fr": "fr-FR"}
ELEVENLABS_MAX_KEYTERMS = 50  # realtime limit: 50 terms of at most 50 characters
GEMINI_MAX_TERMS = 1000


def _terms() -> list[str]:
    if not keywords.ENABLED:
        return []
    return [t for t in keywords.all_terms(keywords.load()) if t.strip()]


def make_stt(lang: str, provider: str | None = None):
    provider = provider or config.STT_PROVIDER
    if provider == "elevenlabs":
        from livekit.plugins import elevenlabs

        terms = [t for t in _terms() if len(t) <= 50][:ELEVENLABS_MAX_KEYTERMS]
        # No language_code: Scribe detects it, so a caller who switches to Turkish is still heard.
        # Manual commits: LiveKit's VAD ends the turn and flushes, which commits the transcript.
        return elevenlabs.STT(
            api_key=config.ELEVENLABS_API_KEY,
            model=config.ELEVENLABS_STT_MODEL,
            tag_audio_events=False,
            **({"keyterms": terms} if terms else {}),
        )
    if provider == "gemini":
        from livekit.plugins.google.beta import GeminiSTT

        ordered = [lang] + [other for other in config.LANGS if other != lang]
        return GeminiSTT(
            api_key=config.GEMINI_API_KEY,
            **({"model": config.GEMINI_STT_MODEL} if config.GEMINI_STT_MODEL else {}),
            language=None,  # detect; the codes below say which languages to expect
            language_codes=[GEMINI_LANGS[code] for code in ordered if code in GEMINI_LANGS],
            custom_vocabulary=_terms()[:GEMINI_MAX_TERMS] or None,
        )
    from livekit.plugins import soniox

    return keywords.StreetHintSTT(
        **({"base_url": config.SONIOX_BASE_URL} if config.SONIOX_BASE_URL else {}),
        params=soniox.STTOptions(
            model=config.SONIOX_MODEL,
            language_hints=[lang] + [other for other in config.LANGS if other != lang],
            enable_language_identification=True,
            context=keywords.context(),
            **config.soniox_endpoint_options(),
        ),
    )
