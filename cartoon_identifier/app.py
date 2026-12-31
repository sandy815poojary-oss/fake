import io
import json
import logging
import os
from typing import Any, Dict, List, Optional, Tuple

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request
from google import genai
from google.genai import types
from PIL import Image, ImageOps, UnidentifiedImageError
from werkzeug.exceptions import RequestEntityTooLarge

# Load environment variables from .env in the app directory
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("cartoon_identifier")

MAX_FILE_SIZE_BYTES = 12 * 1024 * 1024  # 12 MB
MAX_IMAGE_DIMENSION = 1024
ALLOWED_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
ALLOWED_PIL_FORMATS = {"JPEG", "PNG", "WEBP"}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_SIZE_BYTES


def get_gemini_config() -> Tuple[Optional[str], str]:
    """Retrieve Gemini API key and model name from environment variables."""
    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GIMINI_API_KEY")
    if api_key:
        api_key = api_key.strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        api_key = None

    model_name = (os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip()
    return api_key, model_name


def is_allowed_filename(filename: str) -> bool:
    """Check whether the uploaded filename has an allowed image extension."""
    if not filename or "." not in filename:
        return False
    ext = filename.rsplit(".", 1)[1].lower()
    return ext in ALLOWED_EXTENSIONS


def process_uploaded_image(raw_bytes: bytes) -> Tuple[bytes, Dict[str, Any]]:
    """
    Validate, orient, resize, strip metadata, and convert an uploaded image to JPEG in memory.
    Never writes the image to disk.
    """
    if not raw_bytes:
        raise ValueError("The uploaded file is empty.")

    if len(raw_bytes) > MAX_FILE_SIZE_BYTES:
        raise ValueError("File size exceeds the 12 MB limit.")

    # Step 1: Verify image integrity
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img_format = (img.format or "").upper()
            if img_format not in ALLOWED_PIL_FORMATS:
                raise ValueError(
                    "Unsupported image format. Please upload a JPG, JPEG, PNG, or WEBP image."
                )
            img.verify()
    except UnidentifiedImageError as exc:
        raise ValueError("The uploaded file is not a valid image.") from exc
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Unable to process the uploaded image file.") from exc

    # Step 2: Re-open for transformation (verify() closes/invalidates the image)
    with Image.open(io.BytesIO(raw_bytes)) as img:
        # Correct orientation from EXIF
        oriented = ImageOps.exif_transpose(img)

        # Convert transparency / palette modes cleanly to RGB
        if oriented.mode in ("RGBA", "LA") or (
            oriented.mode == "P" and "transparency" in oriented.info
        ):
            rgba_img = oriented.convert("RGBA")
            background = Image.new("RGB", rgba_img.size, (255, 255, 255))
            background.paste(rgba_img, mask=rgba_img.split()[3])
            rgb_img = background
        elif oriented.mode != "RGB":
            rgb_img = oriented.convert("RGB")
        else:
            rgb_img = oriented.copy()

        # Resize large images so the longest side is at most 1024px
        rgb_img.thumbnail(
            (MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION), Image.Resampling.LANCZOS
        )

        # Strip all EXIF / GPS / ICC metadata by creating a clean image from pixel data
        clean_img = Image.new("RGB", rgb_img.size)
        clean_img.putdata(list(rgb_img.getdata()))

        output_buffer = io.BytesIO()
        clean_img.save(output_buffer, format="JPEG", quality=90, optimize=True)
        jpeg_bytes = output_buffer.getvalue()

        metadata = {
            "width": clean_img.width,
            "height": clean_img.height,
            "size_bytes": len(jpeg_bytes),
            "format": "JPEG",
        }
        return jpeg_bytes, metadata


def build_identification_prompt() -> str:
    """Build the structured prompt for cartoon character identification."""
    return (
        "You are an expert cartoon, anime, and animated character analyst. "
        "Examine the provided image carefully.\n\n"
        "Rules:\n"
        "1. Identify any cartoon, anime, or animated character(s) visible in the image.\n"
        "2. If you CANNOT confidently identify the character (for example, it is not an animated/cartoon character, "
        "the image is too blurry/abstract, or you are unsure), set `identified` to false, set `message` to "
        "\"Character not identified\", and return an empty `characters` list. NEVER guess or invent a character name.\n"
        "3. If multiple distinct main cartoon characters are clearly visible, identify each main visible character "
        "separately in the `characters` array.\n"
        "4. Return ONLY valid JSON matching this exact structure:\n"
        "{\n"
        '  "identified": true,\n'
        '  "message": "Character identified successfully.",\n'
        '  "characters": [\n'
        "    {\n"
        '      "name": "Character full name",\n'
        '      "series": "Cartoon or anime series name",\n'
        '      "media_title": "Specific movie or TV show name",\n'
        '      "description": "Clear, engaging 2-3 sentence overview of who the character is.",\n'
        '      "personality": "Key personality traits and temperament.",\n'
        '      "abilities": "Special powers, skills, or abilities (or \'None / Standard abilities\' if not applicable).",\n'
        '      "appearance": "Notable visual features, outfit, colors, and design details.",\n'
        '      "facts": ["Interesting fact 1", "Interesting fact 2", "Interesting fact 3"]\n'
        "    }\n"
        "  ]\n"
        "}"
    )


def identify_with_gemini(
    jpeg_bytes: bytes, api_key: str, model_name: str
) -> Dict[str, Any]:
    """Send processed JPEG bytes to Google Gemini and parse the structured JSON response."""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=30000),
    )

    image_part = types.Part.from_bytes(data=jpeg_bytes, mime_type="image/jpeg")
    prompt = build_identification_prompt()

    response = client.models.generate_content(
        model=model_name,
        contents=[image_part, prompt],
        config=types.GenerateContentConfig(
            temperature=0.2,
            response_mime_type="application/json",
        ),
    )

    raw_text = (response.text or "").strip()
    if not raw_text:
        raise RuntimeError("Empty response received from AI model.")

    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        logger.warning("Failed to parse Gemini JSON response: %s", exc)
        raise RuntimeError("AI returned an unexpected response format.") from exc

    identified = bool(parsed.get("identified", False))
    characters_raw = parsed.get("characters", [])
    if not isinstance(characters_raw, list):
        characters_raw = []

    if not identified or len(characters_raw) == 0:
        return {
            "identified": False,
            "message": "Character not identified",
            "characters": [],
        }

    normalized_characters: List[Dict[str, Any]] = []
    for char in characters_raw:
        if not isinstance(char, dict):
            continue
        name = str(char.get("name") or "").strip()
        if not name or name.lower() in ("unknown", "not identified", "n/a"):
            continue
        facts = char.get("facts")
        if not isinstance(facts, list):
            facts = [str(facts)] if facts else []
        facts = [str(f).strip() for f in facts if str(f).strip()]

        normalized_characters.append(
            {
                "name": name,
                "series": str(char.get("series") or "Unknown Series").strip(),
                "media_title": str(
                    char.get("media_title") or char.get("series") or "Unknown Title"
                ).strip(),
                "description": str(
                    char.get("description") or "No description available."
                ).strip(),
                "personality": str(
                    char.get("personality") or "Not specified."
                ).strip(),
                "abilities": str(
                    char.get("abilities") or "No special powers listed."
                ).strip(),
                "appearance": str(
                    char.get("appearance") or "Not specified."
                ).strip(),
                "facts": facts,
            }
        )

    if not normalized_characters:
        return {
            "identified": False,
            "message": "Character not identified",
            "characters": [],
        }

    return {
        "identified": True,
        "message": str(
            parsed.get("message") or "Character identified successfully."
        ).strip(),
        "characters": normalized_characters,
    }


@app.errorhandler(RequestEntityTooLarge)
def handle_file_too_large(_error: RequestEntityTooLarge):
    """Return a friendly JSON error when an upload exceeds 12 MB."""
    return (
        jsonify(
            {
                "success": False,
                "error": "File size exceeds the maximum limit of 12 MB. Please choose a smaller image.",
            }
        ),
        413,
    )


@app.route("/", methods=["GET"])
def index():
    """Render the Cartoon Identifier AI homepage."""
    return render_template("index.html")


@app.route("/health", methods=["GET"])
def health():
    """Application health check endpoint without exposing secrets."""
    api_key, model_name = get_gemini_config()
    return (
        jsonify(
            {
                "status": "healthy",
                "service": "Cartoon Identifier AI",
                "api_configured": api_key is not None,
                "model": model_name,
            }
        ),
        200,
    )


@app.route("/identify", methods=["POST"])
def identify():
    """Validate, process, and identify an uploaded cartoon character image."""
    api_key, model_name = get_gemini_config()
    if not api_key:
        return (
            jsonify(
                {
                    "success": False,
                    "error": (
                        "AI service is not configured. Please set a valid GEMINI_API_KEY "
                        "in your .env file and restart the server."
                    ),
                    "config_error": True,
                }
            ),
            503,
        )

    if "image" not in request.files:
        return (
            jsonify(
                {
                    "success": False,
                    "error": "No image file was provided. Please select an image to upload.",
                }
            ),
            400,
        )

    uploaded_file = request.files["image"]
    if not uploaded_file or not uploaded_file.filename:
        return (
            jsonify(
                {
                    "success": False,
                    "error": "Please select a valid image file before submitting.",
                }
            ),
            400,
        )

    if not is_allowed_filename(uploaded_file.filename):
        return (
            jsonify(
                {
                    "success": False,
                    "error": "Unsupported file type. Allowed formats: JPG, JPEG, PNG, and WEBP.",
                }
            ),
            400,
        )

    raw_bytes = uploaded_file.read()
    try:
        jpeg_bytes, image_info = process_uploaded_image(raw_bytes)
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400

    try:
        result = identify_with_gemini(jpeg_bytes, api_key, model_name)
    except Exception as exc:
        # Log internally without exposing secrets to the client
        logger.error("Gemini identification error (%s)", type(exc).__name__)
        return (
            jsonify(
                {
                    "success": False,
                    "error": (
                        "The AI identification service encountered an issue or timed out. "
                        "Please verify your API key/model configuration and try again."
                    ),
                }
            ),
            502,
        )

    return (
        jsonify(
            {
                "success": True,
                "identified": result["identified"],
                "message": result["message"],
                "characters": result["characters"],
                "image_info": image_info,
            }
        ),
        200,
    )


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    app.run(host="127.0.0.1", port=port, debug=False)
