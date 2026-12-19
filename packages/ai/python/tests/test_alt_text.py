"""Caption post-processing and length contracts for the alt-text tool.

These pin the pure text transforms that turn a raw BLIP caption into an alt
attribute. No torch, transformers, or model weights are needed, so they run on
the CI shard that only has the test requirements.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import alt_text  # noqa: E402


# ── generation params ────────────────────────────────────────────────


def test_short_is_the_default_budget_and_has_no_prompt():
    char_limit, kwargs, prompt = alt_text.generation_params("short", "neutral")
    assert char_limit == alt_text.LENGTH_CHAR_LIMITS["short"] == 80
    assert kwargs["max_length"] == 24
    assert prompt is None


def test_each_length_gets_a_larger_generation_budget():
    budgets = [
        alt_text.generation_params(length, "neutral")[1]["max_length"]
        for length in ("short", "medium", "detailed")
    ]
    assert budgets == sorted(budgets)
    assert len(set(budgets)) == 3


def test_descriptive_style_sets_a_conditional_prompt():
    _, _, prompt = alt_text.generation_params("medium", "descriptive")
    assert prompt == "a detailed photograph of"


def test_unknown_settings_raise_instead_of_falling_back():
    for length, style in (("tiny", "neutral"), ("short", "poetic")):
        try:
            alt_text.generation_params(length, style)
        except ValueError:
            continue
        raise AssertionError(f"accepted unknown settings {length!r}/{style!r}")


# ── prefix and punctuation ───────────────────────────────────────────


def test_drops_the_boilerplate_opener_blip_adds():
    result = alt_text.postprocess_caption("a photography of a dog on a beach", 80)
    assert result["caption"] == "A dog on a beach."


def test_keeps_a_caption_that_has_no_boilerplate():
    result = alt_text.postprocess_caption("two people riding bicycles", 80)
    assert result["caption"] == "Two people riding bicycles."


def test_preserves_an_exclamation_or_question():
    assert alt_text.postprocess_caption("a cat mid jump!", 80)["caption"].endswith("!")
    assert alt_text.postprocess_caption("is that a fox?", 80)["caption"].endswith("?")


def test_collapses_whitespace_and_space_before_punctuation():
    result = alt_text.postprocess_caption("  a   red   car , parked  ", 80)
    assert result["caption"] == "A red car, parked."


def test_strips_surrounding_quotes():
    result = alt_text.postprocess_caption('"a bowl of fruit"', 80)
    assert result["caption"] == "A bowl of fruit."


def test_empty_model_output_is_reported_not_invented():
    assert alt_text.postprocess_caption("   ", 80) == {"caption": "", "truncated": False}


# ── length caps ──────────────────────────────────────────────────────


LONG = (
    "a group of hikers with backpacks standing on a rocky ridge above a valley "
    "filled with low clouds at sunrise"
)


def test_short_caption_stays_within_its_cap_without_cutting_a_word():
    cap = 40
    result = alt_text.postprocess_caption(LONG, cap)
    caption = result["caption"]
    assert result["truncated"] is True
    assert len(caption) <= cap
    assert caption.endswith(".")
    assert not caption.endswith(" .")
    assert "valley" not in caption
    # Every kept word is whole, not a sliced one.
    assert caption.rstrip(".").lower() in LONG


def test_medium_keeps_more_than_short():
    short = alt_text.postprocess_caption(LONG, alt_text.LENGTH_CHAR_LIMITS["short"])[
        "caption"
    ]
    medium = alt_text.postprocess_caption(LONG, alt_text.LENGTH_CHAR_LIMITS["medium"])[
        "caption"
    ]
    assert len(medium) > len(short)


def test_detailed_keeps_a_caption_inside_its_cap_unchanged():
    caption = "A hiker resting beside a mountain lake."  # 41 chars
    result = alt_text.postprocess_caption(caption, alt_text.LENGTH_CHAR_LIMITS["detailed"])
    assert result == {"caption": caption, "truncated": False}


def test_truncation_prefers_a_sentence_boundary():
    raw = (
        "a red boat sits alone in the harbour at dawn. a second sentence that runs "
        "far past the short cap and keeps going"
    )
    result = alt_text.postprocess_caption(raw, alt_text.LENGTH_CHAR_LIMITS["short"])
    assert result["caption"] == "A red boat sits alone in the harbour at dawn."
    assert result["truncated"] is True


def test_a_single_token_over_the_cap_is_clipped_to_it():
    result = alt_text.postprocess_caption("supercalifragilisticexpialidocious", 10)
    assert result["truncated"] is True
    assert len(result["caption"]) <= 11  # 10 chars plus the closing stop
