import pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.compute as pc, time, pyarrow.parquet as pq
t=time.time()
s=fs.S3FileSystem(anonymous=True,region="us-west-2",request_timeout=60,connect_timeout=20)
d=ds.dataset("overturemaps-us-west-2/release/2026-12-16.0/theme=places/type=place/",filesystem=s,format="parquet")
print(len(d.files),d.schema.names,time.time()-t,flush=True)
f=(ds.field("bbox","xmin")>-8.7)&(ds.field("bbox","xmin")<-2.4)&(ds.field("bbox","ymin")>4.1)&(ds.field("bbox","ymin")<10.8)
tb=d.to_table(filter=f)
print(tb.num_rows,time.time()-t); pq.write_table(tb,"ci.parquet")
