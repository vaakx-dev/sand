import type { Picture } from '../contract'

export function PictureStage({ picture }: { picture: Picture }) {
  const actual = picture.actual()
  return (
    <div
      style={{
        display: 'flex',
        flex: 1,
        padding: 12,
        alignItems: actual ? 'flex-start' : 'center',
        justifyContent: actual ? 'flex-start' : 'center',
        overflow: actual ? 'auto' : 'hidden',
      }}
    >
      {picture.element({
        style: {
          height: 'auto',
          borderRadius: 6,
          maxWidth: actual ? 'none' : '100%',
          cursor: actual ? 'zoom-out' : 'zoom-in',
        },
        onClick: picture.toggle,
      })}
    </div>
  )
}

export const pictureStage = (picture: Picture) => <PictureStage picture={picture} />
