import * as ToastPrimitives from '@radix-ui/react-toast'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'

export const ToastProvider = ToastPrimitives.Provider

export const ToastViewport = forwardRef<ElementRef<typeof ToastPrimitives.Viewport>,
  ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>>((props, ref) =>
  <ToastPrimitives.Viewport ref={ref} className="desk-toast-viewport" {...props}/>)
ToastViewport.displayName = ToastPrimitives.Viewport.displayName

export const Toast = forwardRef<ElementRef<typeof ToastPrimitives.Root>,
  ComponentPropsWithoutRef<typeof ToastPrimitives.Root> & { variant?: 'default' | 'destructive' }>(
  ({ variant = 'default', ...props }, ref) =>
    <ToastPrimitives.Root ref={ref} className="desk-notification-toast" data-variant={variant} {...props}/>)
Toast.displayName = ToastPrimitives.Root.displayName

export const ToastTitle = ToastPrimitives.Title
export const ToastDescription = ToastPrimitives.Description
export const ToastAction = ToastPrimitives.Action
export const ToastClose = ToastPrimitives.Close
