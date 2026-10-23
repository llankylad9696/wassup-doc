import json,sys
from pathlib import Path
import cv2,numpy as np,onnxruntime as ort
from tokenizers import Tokenizer
md=Path(r"C:\Users\munya\Desktop\TQP hyper\Wassup Doc\build\runtime\tools\models\siglip-base-patch16-224")
rows=json.load(open("set.json",encoding="utf-8"))
p=json.loads((md/"preprocessor_config.json").read_text(encoding="utf-8"))
W,H=int(p["size"]["width"]),int(p["size"]["height"]);mean=np.asarray(p["image_mean"],np.float32).reshape(1,1,3);std=np.asarray(p["image_std"],np.float32).reshape(1,1,3)
def prep(img):
    img=cv2.resize(img,(W,H),interpolation=cv2.INTER_CUBIC).astype(np.float32)*float(p.get("rescale_factor",1/255))
    return np.transpose((img-mean)/std,(2,0,1))
def panels(path):
    im=cv2.imread(path,cv2.IMREAD_COLOR)
    if im is None: return []
    im=cv2.cvtColor(im,cv2.COLOR_BGR2RGB);h,w=im.shape[:2]
    if w/h>=2.5: return [im[:, i*w//3:(i+1)*w//3] for i in range(3)]
    return [im]
tok=Tokenizer.from_file(str(md/"tokenizer.json"));tok.enable_truncation(max_length=64);tok.enable_padding(length=64,pad_id=1,pad_token="</s>")
queries=sorted(set(r["query"] for r in rows));qi={q:i for i,q in enumerate(queries)}
so=ort.SessionOptions();so.intra_op_num_threads=3
vis=ort.InferenceSession(str(md/"onnx"/"vision_model_quantized.onnx"),so,providers=["CPUExecutionProvider"])
txt=ort.InferenceSession(str(md/"onnx"/"text_model_quantized.onnx"),so,providers=["CPUExecutionProvider"])
T=[]
for i in range(0,len(queries),32):
    ids=np.asarray([e.ids for e in tok.encode_batch(queries[i:i+32])],np.int64);T.append(txt.run(["pooler_output"],{"input_ids":ids})[0])
T=np.concatenate(T);T/=np.linalg.norm(T,axis=1,keepdims=True)
out=[]
for n,r in enumerate(rows):
    ps=panels(r["img"])
    if not ps: continue
    E=vis.run(["pooler_output"],{"pixel_values":np.asarray([prep(x) for x in ps],np.float32)})[0];E/=np.linalg.norm(E,axis=1,keepdims=True)
    c=E@T[qi[r["query"]]]
    out.append({"key":r["key"],"max":float(c.max()),"mean":float(c.mean())})
    if n%200==0: print(n,flush=True)
json.dump(out,open("scores.json","w"))
print("done",len(out))
