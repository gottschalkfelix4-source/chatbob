import {createServer} from 'vite'
import react from '@vitejs/plugin-react'

const media=process.argv.includes('--media')
const realtime=process.argv.includes('--realtime')
const vite=await createServer({
  configFile:false,envDir:false,plugins:[react()],cacheDir:realtime?'.local/realtime-build/vite':media?'.local/media-build/vite':'.local/voice-build/vite',
  server:{
    host:'127.0.0.1',port:realtime?18838:media?18738:18638,strictPort:true,hmr:false,watch:null,
    proxy:{'/api':realtime?{target:'http://127.0.0.1:18837',ws:true}:media?'http://127.0.0.1:18737':'http://127.0.0.1:18637'},
    fs:{deny:['.env','.env.*','**/.local/**','**/.data/**','**/.git/**','**/*.{key,pem,db,sqlite}']}
  }
})
await vite.listen()
