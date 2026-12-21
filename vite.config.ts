import {defineConfig} from 'vite';
export default defineConfig({root:'frontend',esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:5173,proxy:{'/api':{target:'http://127.0.0.1:8797',changeOrigin:false}}},build:{outDir:'dist',emptyOutDir:true}});
