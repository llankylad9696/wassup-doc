import json
import sys
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


def normalized(values):
    return values / np.maximum(np.linalg.norm(values, axis=1, keepdims=True), 1e-12)


def main():
    job = json.load(sys.stdin)
    model_dir = Path(job["modelDir"])
    images = job["images"]
    texts = job["texts"]
    if not isinstance(images, list) or not images or not isinstance(texts, list) or not texts:
        raise ValueError("images and texts must be non-empty arrays")

    processor = json.loads((model_dir / "preprocessor_config.json").read_text(encoding="utf-8"))
    width = int(processor["size"]["width"])
    height = int(processor["size"]["height"])
    mean = np.asarray(processor["image_mean"], dtype=np.float32).reshape(1, 1, 3)
    std = np.asarray(processor["image_std"], dtype=np.float32).reshape(1, 1, 3)
    image_tensors = []
    for image_path in images:
        image = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("unable to read image: " + str(image_path))
        image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        image = cv2.resize(image, (width, height), interpolation=cv2.INTER_CUBIC)
        pixels = image.astype(np.float32)
        if processor.get("do_rescale", True):
            pixels *= float(processor.get("rescale_factor", 1 / 255))
        if processor.get("do_normalize", True):
            pixels = (pixels - mean) / std
        image_tensors.append(np.transpose(pixels, (2, 0, 1)))

    tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=64)
    # SigLIP was trained with padding="max_length" (64 tokens, pad = "</s>" id 1); shorter padding degrades the text embedding.
    tokenizer.enable_padding(length=64, pad_id=1, pad_token="</s>")
    encoded = tokenizer.encode_batch([str(text) for text in texts])
    input_ids = np.asarray([row.ids for row in encoded], dtype=np.int64)

    vision = ort.InferenceSession(str(model_dir / "onnx" / "vision_model_quantized.onnx"), providers=["CPUExecutionProvider"])
    text = ort.InferenceSession(str(model_dir / "onnx" / "text_model_quantized.onnx"), providers=["CPUExecutionProvider"])
    image_embeddings = vision.run(["pooler_output"], {"pixel_values": np.asarray(image_tensors, dtype=np.float32)})[0]
    text_embeddings = text.run(["pooler_output"], {"input_ids": input_ids})[0]
    cosines = normalized(image_embeddings) @ normalized(text_embeddings).T
    json.dump({"cos": cosines.tolist()}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
