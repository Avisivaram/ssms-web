import React from 'react';
import { APP_NAME } from '../app-name';
import Modal from '../common/Modal';
import useAppContext from '../utilities/use-app-context';
import AboutContent from './AboutContent';

interface Props {
  visible: boolean;
  onClose: () => void;
}

function AboutModal({ visible, onClose }: Props) {
  const { version } = useAppContext();
  return (
    <>
      <Modal
        width={650}
        title={`About ${APP_NAME}`}
        visible={visible}
        onClose={onClose}
      >
        <AboutContent version={version} />
      </Modal>
    </>
  );
}

export default React.memo(AboutModal);
