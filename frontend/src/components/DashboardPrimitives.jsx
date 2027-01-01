import React, { useEffect, useState } from 'react';
import { StatusBadge } from './StatusBadge.jsx';
export const Panel = ({ title, children }) => <section style={{background:'#0b1b2d',border:'1px solid #243c55',borderRadius:12,padding:14,minWidth:0,color:'#eef5ff'}}><h3 style={{marginTop:0}}>{title}</h3>{children}</section>;
export const Muted = ({children}) => <p style={{color:'#a8b8ca',fontSize:12}}>{children}</p>;
export const ActionButton = ({children,...props}) => <button {...props} style={{background:'#173653',color:'#eef5ff',border:'1px solid #355a7a',borderRadius:7,padding:'8px 11px',cursor:'pointer',...props.style}}>{children}</button>;
export function useResource(loader, deps = []) { const [value,setValue]=useState(null),[error,setError]=useState(null); useEffect(()=>{let active=true;loader().then(v=>{if(active){setValue(v);setError(null)}}).catch(e=>{if(active)setError(e)});return()=>{active=false}},deps);return {value,error,refresh:()=>loader().then(setValue).catch(setError)}; }
export { StatusBadge };
