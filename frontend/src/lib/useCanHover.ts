import { useEffect, useState } from 'react'

export const useCanHover = () => {
  const [can, setCan] = useState(() => matchMedia('(hover: hover) and (pointer: fine)').matches)
  useEffect(() => {
    const mq = matchMedia('(hover: hover) and (pointer: fine)')
    const onChange = () => setCan(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return can
}
