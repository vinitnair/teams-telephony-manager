import * as React from 'react'
import { cn } from '@/lib/utils'

function Avatar({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full', className)}
      {...props}
    >
      {children}
    </div>
  )
}

function AvatarImage({
  className,
  alt,
  src,
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement>) {
  return (
    <img
      src={src}
      alt={alt}
      className={cn('absolute inset-0 z-10 h-full w-full object-cover', className)}
      {...props}
    />
  )
}

function AvatarFallback({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('bg-muted flex h-full w-full items-center justify-center rounded-full', className)} {...props}>
      {children}
    </div>
  )
}

export { Avatar, AvatarImage, AvatarFallback }
