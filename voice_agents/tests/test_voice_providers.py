"""Which service hears and speaks: ElevenLabs when its key is set, else Gemini. No API calls."""
import pytest

from voice import config, listen, voices


@pytest.mark.parametrize("eleven, gemini, wanted, expected", [
    ("sk_x", "g", "auto", "elevenlabs"),
    ("", "g", "auto", "gemini"),
    ("", "", "auto", "legacy"),
    ("sk_x", "g", "gemini", "gemini"),  # VOICE_PROVIDER by hand wins
])
def test_auto_provider_prefers_elevenlabs_then_gemini(eleven, gemini, wanted, expected):
    assert config.auto_provider(eleven, gemini, wanted) == expected


def test_gemini_tts_options_use_one_multilingual_voice(monkeypatch):
    monkeypatch.setitem(config.GEMINI_VOICES, "tr", "Kore")
    monkeypatch.setitem(config.GEMINI_VOICES, "el", "Puck")
    assert voices.options("gemini", "tr") == {"voice_name": "Kore"}
    assert voices.options("gemini", "el") == {"voice_name": "Puck"}


def test_gemini_tts_is_built_with_the_brain_key_and_switches_voice(monkeypatch):
    monkeypatch.setattr(config, "GEMINI_API_KEY", "not-a-real-key")  # building the client makes no request
    monkeypatch.setitem(config.GEMINI_VOICES, "el", "Puck")
    monkeypatch.setitem(config.GEMINI_VOICES, "tr", "Kore")
    tts = voices.make_tts("el", "gemini")
    assert voices.provider_of(tts) == "gemini"
    assert tts._opts.voice_name == "Puck"
    voices.switch(tts, "tr")
    assert tts._opts.voice_name == "Kore"


def test_elevenlabs_stt_detects_the_language_and_gets_keyterms(monkeypatch):
    monkeypatch.setattr(config, "ELEVENLABS_API_KEY", "not-a-real-key")
    stt = listen.make_stt("el", "elevenlabs")
    assert type(stt).__module__.startswith("livekit.plugins.elevenlabs")
    assert stt._opts.model_id == config.ELEVENLABS_STT_MODEL
    assert stt._opts.language_code is None
    assert stt.capabilities.streaming


def test_gemini_stt_expects_the_call_language_first(monkeypatch):
    monkeypatch.setattr(config, "GEMINI_API_KEY", "not-a-real-key")
    stt = listen.make_stt("tr", "gemini")
    assert type(stt).__module__.startswith("livekit.plugins.google")
    assert stt._opts.language_codes[0] == "tr-TR"
    assert set(stt._opts.language_codes) == {"el-GR", "tr-TR", "en-US", "fr-FR"}


def test_soniox_keeps_the_street_hints(monkeypatch):
    monkeypatch.setenv("SONIOX_API_KEY", "not-a-real-key")
    assert isinstance(listen.make_stt("el", "soniox"), listen.keywords.StreetHintSTT)
