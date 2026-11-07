const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {imageType}=require('./artwork.cjs');

// Compare original encoded bytes, never folder covers or re-encoded thumbnails.
async function analyzeEmbeddedArtwork(ids,{extract,inspect,active=()=>true}){
  let first=null,same=true,totalBytes=0,imageCount=0,tracksWithArt=0;const single=[];
  const check=()=>{if(!active())throw new Error('Artwork analysis canceled');};
  for(const id of ids){
    check();const pictures=await extract(id);check();if(pictures.length)tracksWithArt++;
    for(const picture of pictures){
      check();const stat=await fs.stat(picture.file);if(stat.size>32*1024*1024)throw new Error('Embedded image exceeds the analysis size limit');
      const data=await fs.readFile(picture.file);check();
      const mime=imageType(data);if(!mime)throw new Error('Embedded artwork uses an unsupported image format');
      totalBytes+=data.length;imageCount++;
      if(first&&!first.data.equals(data))same=false;
      if(!first||ids.length===1){
        const {width,height}=inspect(data);if(!(width>0&&height>0))throw new Error('Could not decode embedded artwork');
        const hash=createHash('sha256').update(data).digest('hex');
        const image={url:'mumedia-art://cover/'+hash,width,height,bytes:data.length};
        if(!first)first={data,image};if(ids.length===1)single.push(image);
      }
    }
  }
  check();
  const status=!imageCount?'empty':ids.length===1||imageCount===1?'single':same?'identical':'different';
  return {status,trackCount:ids.length,tracksWithArt,imageCount,totalBytes,images:status==='single'?(ids.length===1?single:[first.image]):status==='identical'?[first.image]:[]};
}
module.exports={analyzeEmbeddedArtwork};
