// The Orca worker is transpiled to a virtual path. Pass fixed source via -c,
// and send all variable data over stdin. Only digests and vectors go to disk.
export const encoder = String.raw`
import hashlib, json, os, sqlite3, sys
from pathlib import Path
import numpy as np
from sentence_transformers import SentenceTransformer

os.umask(0o077)
query, docs = json.load(sys.stdin)
model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2",
                            device="cpu", local_files_only=True)
model.max_seq_length = 96
def encode(items):
    return model.encode(items, normalize_embeddings=True, batch_size=48,
                        show_progress_bar=False, convert_to_numpy=True)
directory = Path.home() / ".cache" / "orca-trails"
directory.mkdir(mode=0o700, parents=True, exist_ok=True)
db = sqlite3.connect(directory / "minilm-l6-v2-96.sqlite")
db.execute("create table if not exists vectors (digest text primary key, vector blob)")
digests = [hashlib.sha256(text.encode()).hexdigest() for text in docs]
unique = dict(zip(digests, docs))
vectors = {k: np.frombuffer(v, dtype=np.float32) for k, v in
           db.execute("select digest, vector from vectors") if k in unique}
missing = [k for k in unique if k not in vectors]
for i in range(0, len(missing), 192):
    keys = missing[i:i+192]
    batch = encode([unique[k] for k in keys])
    vectors.update(zip(keys, batch))
    with db:
        db.executemany("insert or replace into vectors values (?, ?)",
                       ((key, vec.tobytes()) for key, vec in zip(keys, batch)))
db.close()
scores = np.stack([vectors[k] for k in digests]) @ encode([query])[0]
print(json.dumps([int(i) for i in np.argsort(-scores) if scores[i] >= 0.22]))
`
