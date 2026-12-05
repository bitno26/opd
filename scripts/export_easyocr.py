"""Export the official EasyOCR 1.7.2 weights as browser inference graphs."""
import argparse
import json
from pathlib import Path

import easyocr
import numpy as np
import onnx
import onnxruntime as ort
import torch


LANGUAGES = {
    "ar-en": ["ar", "en"],
    "en": ["en"],
    "fr-en": ["fr", "en"],
}


class Detector(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, image):
        scores, _ = self.model(image)
        return scores


class Recognizer(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, image):
        features = self.model.FeatureExtraction(image)
        # Equivalent to EasyOCR's permute, adaptive pooling to height 1, and squeeze.
        sequence = features.mean(dim=2).transpose(1, 2)
        return self.model.Prediction(self.model.SequenceModeling(sequence).contiguous())


def export_model(module, output, inputs, output_name, axes):
    module.eval()
    torch.onnx.export(
        module, (inputs[0],), output, input_names=["image"], output_names=[output_name],
        dynamic_axes=axes, opset_version=17, dynamo=False,
    )
    onnx.checker.check_model(str(output))
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(output), sess_options=opts, providers=["CPUExecutionProvider"])
    with torch.inference_mode():
        for sample in inputs:
            predicted = session.run([output_name], {"image": sample.numpy()})[0]
            np.testing.assert_allclose(predicted, module(sample).numpy(), rtol=1e-3, atol=1e-3)
    print(f"Verified {output.name}: {output.stat().st_size:,} bytes", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    torch.manual_seed(4)

    config = {}
    for index, (key, languages) in enumerate(LANGUAGES.items()):
        reader = easyocr.Reader(
            languages, gpu=False, quantize=False, download_enabled=False, verbose=False,
            model_storage_directory=str(args.weights), user_network_directory=str(args.output),
            detector=index == 0,
        )
        if index == 0:
            export_model(Detector(reader.detector), args.output / "craft.onnx",
                         [torch.rand(1, 3, 96, 128), torch.rand(1, 3, 160, 96)], "scores",
                         {"image": {2: "height", 3: "width"}, "scores": {1: "map_h", 2: "map_w"}})

        samples = [torch.rand(1, 1, 64, 192), torch.rand(1, 1, 64, 320)]
        recon = Recognizer(reader.recognizer)
        with torch.inference_mode():
            for sample in samples:
                torch.testing.assert_close(recon(sample), reader.recognizer(sample, None))
        export_model(recon, args.output / f"{key}.onnx", samples, "logits",
                     {"image": {3: "width"}, "logits": {1: "steps"}})
        config[key] = {
            "characters": reader.converter.character,
            "allowed": [index for index, char in enumerate(reader.converter.character)
                        if index == 0 or char in reader.lang_char],
            "rtlModel": reader.model_lang == "arabic",
        }
    (args.output / "alphabet.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
