import { useContext } from 'react'
import { SocketContext } from '../context/socketContextObject'

export function useSocket() {
  return useContext(SocketContext)
}
