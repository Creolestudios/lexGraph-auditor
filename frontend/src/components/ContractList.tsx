'use client';

import { useState, useEffect } from 'react';
import { DocumentTextIcon, CheckCircleIcon, XCircleIcon } from '@heroicons/react/24/outline';

interface ContractListProps {
  token: string;
}

interface Contract {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  metadata?: any;
}

export const ContractList = ({ token }: ContractListProps) => {
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedContract, setSelectedContract] = useState<string | null>(null);
  const [contractDetails, setContractDetails] = useState<any>(null);
  const [compliance, setCompliance] = useState<any>(null);

  useEffect(() => {
    // In a real app, you would fetch contracts from the API
    // For now, this is a placeholder
    setLoading(false);
  }, []);

  const handleViewContract = async (contractId: string) => {
    setSelectedContract(contractId);
    
    try {
      const [detailsRes, complianceRes] = await Promise.all([
        fetch(
          `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'}/contracts/${contractId}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        ),
        fetch(
          `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'}/contracts/${contractId}/compliance`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        ),
      ]);

      const details = await detailsRes.json();
      const complianceData = await complianceRes.json();

      setContractDetails(details);
      setCompliance(complianceData);
    } catch (err) {
      console.error('Failed to fetch contract details:', err);
    }
  };

  if (loading) {
    return <div className="text-center py-8">Loading contracts...</div>;
  }

  if (contracts.length === 0) {
    return (
      <div className="text-center py-8 text-gray-500">
        No contracts uploaded yet. Upload your first contract to get started.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {contracts.map((contract) => (
        <div
          key={contract.id}
          className="border rounded-lg p-4 hover:bg-gray-50 cursor-pointer"
          onClick={() => handleViewContract(contract.id)}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <DocumentTextIcon className="h-8 w-8 text-primary-500" />
              <div>
                <h3 className="font-medium text-gray-900">{contract.name}</h3>
                <p className="text-sm text-gray-500">
                  Uploaded: {new Date(contract.createdAt).toLocaleDateString()}
                </p>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              {contract.status === 'processed' ? (
                <CheckCircleIcon className="h-6 w-6 text-green-500" />
              ) : contract.status === 'failed' ? (
                <XCircleIcon className="h-6 w-6 text-red-500" />
              ) : (
                <div className="h-6 w-6 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
              )}
              <span className="text-sm text-gray-600 capitalize">{contract.status}</span>
            </div>
          </div>
        </div>
      ))}

      {selectedContract && contractDetails && (
        <ContractDetailsModal
          contract={contractDetails}
          compliance={compliance}
          onClose={() => {
            setSelectedContract(null);
            setContractDetails(null);
            setCompliance(null);
          }}
        />
      )}
    </div>
  );
};

const ContractDetailsModal = ({
  contract,
  compliance,
  onClose,
}: {
  contract: any;
  compliance: any;
  onClose: () => void;
}) => {
  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg p-6 max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-2xl font-bold">Contract Details</h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <h3 className="font-semibold mb-2">Compliance Status</h3>
            {compliance ? (
              <div className={`p-4 rounded-lg ${compliance.isCompliant ? 'bg-green-50' : 'bg-red-50'}`}>
                <div className="flex items-center space-x-2">
                  {compliance.isCompliant ? (
                    <CheckCircleIcon className="h-6 w-6 text-green-500" />
                  ) : (
                    <XCircleIcon className="h-6 w-6 text-red-500" />
                  )}
                  <span className={compliance.isCompliant ? 'text-green-700' : 'text-red-700'}>
                    {compliance.isCompliant ? 'Compliant' : 'Non-Compliant'}
                  </span>
                </div>
                {compliance.issues && compliance.issues.length > 0 && (
                  <ul className="mt-2 list-disc list-inside">
                    {compliance.issues.map((issue: string, index: number) => (
                      <li key={index} className="text-red-700">{issue}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <p className="text-gray-500">Compliance check not available</p>
            )}
          </div>

          <div>
            <h3 className="font-semibold mb-2">Contract Information</h3>
            <pre className="bg-gray-50 p-4 rounded overflow-auto text-sm">
              {JSON.stringify(contract, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
