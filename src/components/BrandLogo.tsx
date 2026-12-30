export interface BrandLogoProps {
	className?: string;
}

export function BrandLogo({ className = 'h-7 w-7 rounded-lg sm:h-8 sm:w-8' }: BrandLogoProps) {
	return (
		<div
			className={`from-accent to-accent-hover flex shrink-0 items-center justify-center bg-linear-to-br ${className}`}
			aria-hidden="true"
		>
			<svg
				className="h-full w-full"
				viewBox="0 0 512 512"
				fill="none"
				stroke="#fff"
				strokeWidth={28}
				strokeLinecap="round"
				strokeLinejoin="round"
			>
				<path d="M128 352l78.4-78.4a34 34 0 0148.08 0L336 352" />
				<path d="M304 320l27.2-27.2a34 34 0 0148.08 0L416 328" />
				<circle cx="200" cy="200" r="20" fill="#fff" stroke="none" />
			</svg>
		</div>
	);
}
