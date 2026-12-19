import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
const WeddingPlanner = lazy(() => import('@/venue/WeddingPlanner'));
export const Route = createFileRoute('/')({
 ssr: false,
 head: () => ({meta:[
 {title:'Shaadi — A place for everyone'},
 {name:'description',content:'Explore a splendid winter wedding pavilion in 3D. Plan tables, inspect guest seating, and keep every guest comfortable.'},
 {property:'og:title',content:'Shaadi — A place for everyone'},
 {property:'og:description',content:'A thoughtful, interactive 3D winter wedding seating workspace.'},
 {property:'og:type',content:'website'},
 {name:'twitter:card',content:'summary_large_image'},
 ]}),
 component: Index,
});
function Index(){return <Suspense fallback={<div className="app-loading">Preparing your celebration…</div>}><WeddingPlanner/></Suspense>;}
